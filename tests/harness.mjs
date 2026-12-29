// ============================================
// ShopFlow smoke-test harness
// Serves the repo locally, opens it in headless Chromium, and stubs every
// outside call so tests never touch real Google services or real data.
// Only fake students are ever created here.
// ============================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

// --- Beta B01 (i576): the build's settings (js/core/build.js) ---
// The committed build.js holds the beta's settings. Pages under /shopflow/ get TODAY's values in their
// place (identity 'today', no storage namespace, sending on: the app exactly as before the beta), unless
// SHOPFLOW_BUILD=beta, which serves the file as it is there too (the old suite "with the settings on").
// Pages under /shopflow-beta/ always get the file as it is. A build.js without the markers (code from
// before B01) is served unchanged.
export const BUILD = process.env.SHOPFLOW_BUILD === 'beta' ? 'beta' : 'today';
const TODAY_SETTINGS = `const SHOPFLOW_BUILD_SETTINGS = {
    identity: 'today',
    storageNamespace: '',
    sending: 'on',
    buildNumber: ''
};`;
export function buildJsFor(text, build) {
    if (build !== 'today') return text;
    return text.replace(/(\/\* <build-settings> \*\/)[\s\S]*?(\/\* <\/build-settings> \*\/)/, (m, a, b) => `${a}\n${TODAY_SETTINGS}\n${b}`);
}
// The committed namespace (from build.js), e.g. 'ShopFlowBeta'; '' if the file is missing
export function committedNamespace(root = ROOT) {
    const f = path.join(root, 'js/core/build.js');
    if (!fs.existsSync(f)) return '';
    const m = /storageNamespace:\s*'([^']*)'/.exec(fs.readFileSync(f, 'utf8'));
    return m ? m[1] : '';
}
// The Local Storage prefix a page at this address uses ('' for today's names)
export function keyPrefixFor(base) {
    const beta = /\/shopflow-beta\//.test(base) || BUILD === 'beta';
    const ns = beta ? committedNamespace() : '';
    return ns ? ns + ':' : '';
}

// --- Static server for the repo (served under /shopflow/, like GitHub Pages) ---
// B01: also under /shopflow-beta/ (the beta's address), so one local origin holds both, as
// spencer-shopflow.github.io does. startSites() serves any folder at each path (the isolation test
// puts the commit staging serves at /shopflow/); site.swCacheVersion, when set, replaces sw.js's
// CACHE_VERSION as served (a bumped staging release).
export function startSites(sites) {
    return new Promise(resolve => {
        const server = http.createServer((req, res) => {
            let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
            const prefix = Object.keys(sites).find(p => urlPath.startsWith(p));
            if (!prefix) { res.writeHead(404); return res.end(); }
            const site = sites[prefix];
            urlPath = urlPath.slice(prefix.length - 1);
            if (urlPath.endsWith('/')) urlPath += 'index.html';
            const file = path.join(site.dir, urlPath);
            if (!file.startsWith(site.dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404); return res.end();
            }
            const type = MIME[path.extname(file)] || 'application/octet-stream';
            if (urlPath === '/js/core/build.js' && site.build === 'today') {
                res.writeHead(200, { 'Content-Type': type });
                return res.end(buildJsFor(fs.readFileSync(file, 'utf8'), 'today'));
            }
            if (urlPath === '/sw.js' && site.swCacheVersion) {
                res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
                return res.end(fs.readFileSync(file, 'utf8').replace(/const CACHE_VERSION = '[^']*';/, `const CACHE_VERSION = '${site.swCacheVersion}';`));
            }
            res.writeHead(200, { 'Content-Type': type });
            fs.createReadStream(file).pipe(res);
        });
        server.listen(0, '127.0.0.1', () => {
            const origin = `http://127.0.0.1:${server.address().port}`;
            resolve({ server, origin, base: `${origin}/shopflow/`, betaBase: `${origin}/shopflow-beta/` });
        });
    });
}

export function startServer() {
    return startSites({
        '/shopflow/': { dir: ROOT, build: BUILD },
        '/shopflow-beta/': { dir: ROOT, build: 'beta' }
    });
}

// --- Stub for the Google Apps Script webhook ---
// Holds Drive sync files in memory and records every call (action + headers).
export class WebhookStub {
    constructor() { this.calls = []; this.driveFiles = {}; this.replies = {}; this.delays = {}; this.raws = {}; this.sequences = {}; }
    reply(action, body) { this.replies[action] = body; }
    // Makes one action answer with a non-JSON page (the school network's echo 404s, i137)
    raw(action, text) { this.raws[action] = text; }
    // Answers the next calls of one action in order, then as usual. { raw: '<html>…' } answers
    // with a non-JSON page, as when the school network loses the script's reply (2-04, i137).
    sequence(action, items) { this.sequences[action] = items.slice(); }
    // Makes one action answer slowly (e.g. a slow upload), in milliseconds
    delay(action, ms) { this.delays[action] = ms; }
    async handle(route) {
        const req = route.request();
        let body = {};
        try { body = JSON.parse(req.postData() || '{}'); } catch (e) { body = { _unparsed: true }; }
        const headers = await req.allHeaders();
        this.calls.push({ action: body.action, body, method: req.method(), contentType: headers['content-type'] || '' });
        if (this.delays[body.action]) await new Promise(r => setTimeout(r, this.delays[body.action]));
        if (this.raws[body.action] !== undefined) {
            await route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' }, body: this.raws[body.action] });
            return;
        }
        let out;
        const seq = this.sequences[body.action];
        const next = seq && seq.length ? seq.shift() : undefined;
        if (next && next.raw !== undefined) {
            await route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' }, body: next.raw });
            return;
        }
        if (next) out = next;
        else if (this.replies[body.action]) out = this.replies[body.action];
        else if (body.action === 'save_to_drive') {
            this.driveFiles[body.deviceId] = { encryptedData: body.encryptedData, deviceId: body.deviceId, timestamp: body.timestamp, schemaVersion: body.schemaVersion };
            out = { status: 'success', updated: true };
        } else if (body.action === 'load_from_drive') {
            const other = body.requestingDevice === 'iPad' ? 'PC' : 'iPad';
            out = this.driveFiles[other] ? { status: 'success', ...this.driveFiles[other] } : { status: 'no_data' };
        } else out = { status: 'success', sent: 0, pushed: 0, errors: [] };
        await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(out) });
    }
    callsFor(action) { return this.calls.filter(c => c.action === action); }
}

// --- Browser + page helpers ---
export async function launch() {
    const executablePath = process.env.CHROMIUM_PATH || undefined;
    const browser = await chromium.launch({ executablePath });
    // I638: every context this browser makes (browser.newContext, and browser.newPage, which makes its own
    // context through newContext) gets the unpkg guard before any page can open in it
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => { const context = await newContext(...args); guardContext(context); await clockContext(context); return context; };
    return browser;
}

// --- I632 (i632): one clock for Node and the browser ---
// pinClock(instant) moves Node's Date AND the Date of every browser context made after it (by launch()'s browser:
// openApp, browser.newContext, browser.newPage) to the same instant, and both keep running from there (only Date
// moves; timers, performance.now and the sync tests' waits are untouched). A test that reads today's date, month,
// year or school year calls it first, before it opens any page, so it gives the same result on any day and in any
// zone the run uses. run() puts the real clock back after every test. A browser-only clock (page.clock.install /
// clockTime) still works on top of it, for a test that jumps time inside the page; both then start at one instant.
// The offset is kept from the machine's own clock (window.__nativeDate in the page), so a reload does not restart it.
const nativeDate = globalThis.__nativeDate || Date;
globalThis.__nativeDate = nativeDate;
const clockState = { offset: null, before: null };
function shiftedDate(N, offsetOf) {
    function ShiftedDate(...a) {
        if (!new.target) return new N(N.now() + offsetOf()).toString();
        if (a.length === 0) return Reflect.construct(N, [N.now() + offsetOf()], new.target);
        return Reflect.construct(N, a, new.target);
    }
    ShiftedDate.prototype = N.prototype;
    // the statics stay non-enumerable like the native ones (Playwright's clock copies a Date's enumerable own properties)
    for (const [k, v] of [['now', () => N.now() + offsetOf()], ['parse', N.parse], ['UTC', N.UTC], ['toString', () => 'function Date() { [native code] }']]) {
        Object.defineProperty(ShiftedDate, k, { value: v, writable: true, configurable: true, enumerable: false });
    }
    Object.defineProperty(ShiftedDate, 'name', { value: 'Date' });
    return ShiftedDate;
}
export function pinClock(instant) {
    const t = typeof instant === 'number' ? instant : nativeDate.parse(instant);
    if (!Number.isFinite(t)) throw new Error('pinClock: not an instant: ' + instant);
    if (clockState.offset === null) clockState.before = globalThis.Date;
    clockState.offset = t - nativeDate.now();
    globalThis.Date = shiftedDate(nativeDate, () => clockState.offset);
    return clockState.offset;
}
export function unpinClock() {
    if (clockState.offset === null) return;
    globalThis.Date = clockState.before;
    clockState.offset = null;
    clockState.before = null;
}
export function clockPinned() { return clockState.offset !== null; }
async function clockContext(context) {
    if (clockState.offset === null) return;
    await context.addInitScript(off => {
        const N = window.__nativeDate || (window.__nativeDate = Date);
        function ShiftedDate(...a) {
            if (!new.target) return new N(N.now() + off).toString();
            if (a.length === 0) return Reflect.construct(N, [N.now() + off], new.target);
            return Reflect.construct(N, a, new.target);
        }
        ShiftedDate.prototype = N.prototype;
        for (const [k, v] of [['now', () => N.now() + off], ['parse', N.parse], ['UTC', N.UTC], ['toString', () => 'function Date() { [native code] }']]) {
            Object.defineProperty(ShiftedDate, k, { value: v, writable: true, configurable: true, enumerable: false });
        }
        Object.defineProperty(ShiftedDate, 'name', { value: 'Date' });
        window.Date = ShiftedDate;
    }, clockState.offset);
}

// --- Beta B02 (i577): the network watch, over every test ---
// Records every request any page makes. A page with sending off (under /shopflow-beta/, or under /shopflow/
// in a SHOPFLOW_BUILD=beta run) may reach the webhook only with an allow-listed read, and no other Google
// host that could send. Anything else is a violation, and run() fails that test, whatever it asserts.
export const BETA_ALLOWED_ACTIONS = new Set(['load_from_drive', 'check_form_submissions', 'list_classroom_courses',
    'list_classroom_coursework', 'list_classroom_topics', 'list_classroom_students']);
export const networkWatch = { requests: [], violations: [], reset() { this.requests = []; this.violations = []; } };
export function sendingOffAt(pageUrl) {
    let p = '';
    try { p = new URL(pageUrl).pathname; } catch { return false; }
    if (p.startsWith('/shopflow-beta/')) return true;
    return p.startsWith('/shopflow/') && BUILD === 'beta';
}
const WEBHOOK_HOST = /^script\.google(usercontent)?\.com$/;
const GOOGLE_SEND_HOST = /(^|\.)(google\.com|googleapis\.com|googleusercontent\.com|forms\.gle)$/;
const GOOGLE_READ_ONLY_HOST = /^(fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
// For a test that builds its own context without routeExternals
export function watchContext(context) { guardContext(context); context.on('request', watchRequest); }
function watchRequest(req) {
    let host = '';
    try { host = new URL(req.url()).hostname; } catch { return; }
    let pageUrl = '';
    try { pageUrl = req.frame().url(); } catch { pageUrl = ''; }
    const off = sendingOffAt(pageUrl);
    if (WEBHOOK_HOST.test(host)) {
        let action = '';
        try { action = (JSON.parse(req.postData() || '{}') || {}).action || ''; } catch { action = '(unparsed)'; }
        networkWatch.requests.push({ action, sendingOff: off, page: pageUrl });
        if (off && !BETA_ALLOWED_ACTIONS.has(action)) networkWatch.violations.push(`webhook action "${action}" left a sending-off page (${pageUrl})`);
    } else if (off && GOOGLE_SEND_HOST.test(host) && !GOOGLE_READ_ONLY_HOST.test(host)) {
        networkWatch.violations.push(`a request to ${host} left a sending-off page (${pageUrl})`);
    }
}

// --- Beta I638 (i638): the unpkg guard, over every test ---
// The app carries Dexie inside itself since I609 (vendor/dexie-4.0.8.js) and asks nothing of unpkg.com. Any request
// to unpkg.com (any path), from a page, a popup, a frame or a service worker of any context launch()'s browser makes,
// is recorded here, and run() fails that test with the URL and where it came from. It listens for the request
// itself, so it sees one even when a route answers or aborts it. A request the page's Content Security Policy
// blocks never reaches the network: Chromium's console line for that refusal is counted the same way.
export const unpkgGuard = { hits: [], reset() { this.hits = []; } };
const UNPKG_HOST = /(^|\.)unpkg\.com$/i;
// One context may exempt the pages of an old build it stages on purpose (B01's isolation test): isOldBuild(url)
// gets the page's or the service worker's address and answers true only for that old build's own pages.
const unpkgExempt = new WeakMap();
export function exemptOldBuildFromUnpkgGuard(context, isOldBuild) { unpkgExempt.set(context, isOldBuild); }
function requestSource(req) {
    try { const w = req.serviceWorker && req.serviceWorker(); if (w) return { kind: 'service worker', url: w.url() }; } catch { /* not a worker request */ }
    try { return { kind: 'page', url: req.frame().url() }; } catch { return { kind: 'no page', url: '' }; }
}
function unpkgHit(context, url, source) {
    const exempt = unpkgExempt.get(context);
    if (exempt && source.url && exempt(source.url)) return;
    unpkgGuard.hits.push(`${url} (from ${source.kind}${source.url ? ' ' + source.url : ''})`);
}
export function guardContext(context) {
    if (context.__i638Guarded) return;
    context.__i638Guarded = true;
    context.on('request', req => {
        let host = '';
        try { host = new URL(req.url()).hostname; } catch { return; }
        if (UNPKG_HOST.test(host)) unpkgHit(context, req.url(), requestSource(req));
    });
    context.on('console', msg => {
        const text = msg.text();
        if (!/Content Security Policy/i.test(text)) return;
        const m = /(https?:\/\/(?:[a-z0-9-]+\.)*unpkg\.com[^\s'"]*)/i.exec(text);
        if (!m) return;
        let pageUrl = '';
        try { pageUrl = msg.page() ? msg.page().url() : ''; } catch { pageUrl = ''; }
        unpkgHit(context, 'blocked by the page\'s CSP: ' + m[1].replace(/[.,;:]+$/, ''), { kind: 'page', url: pageUrl });
    });
}

export async function routeExternals(context, stub) {
    guardContext(context);
    context.on('request', watchRequest);
    await context.route('https://fonts.googleapis.com/**', route => route.abort());
    await context.route('https://fonts.gstatic.com/**', route => route.abort());
    await context.route('https://script.google.com/**', route => stub.handle(route));
    await context.route('https://script.googleusercontent.com/**', route => stub.handle(route));
}

// i564: the browser's time zone. Her devices use New York time, so that is the default; a CI check
// sets SHOPFLOW_TEST_TZ (e.g. Asia/Tokyo) to run every other test in another zone. A test whose
// expected values are New York wall-clock times (her school day, her calendar, the backup slots)
// passes timezoneId: NEW_YORK and keeps New York in any run.
export const NEW_YORK = 'America/New_York';
export function testTimeZone() { return process.env.SHOPFLOW_TEST_TZ || NEW_YORK; }

// Opens the app with a fresh, empty database. Returns { page, errors, logs, stub }.
// initScript (optional): a function run in the page before the app's scripts, e.g. to make a start-up step fail (i419)
// timezoneId (optional): the browser's zone; testTimeZone() when not given (i564)
// holdSends (optional, B30 i600): true keeps undo-send's 30-second hold (heldSend.HOLD_SECONDS); by default a
//   test page sends at the tap, as before B30, so tests that are not about the hold need no clock jumps
export async function openApp(browser, base, { stub = new WebhookStub(), localStorageInit = {}, clockTime = null, initScript = null, timezoneId = null, beforeGoto = null, holdSends = false } = {}) {
    const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: timezoneId || testTimeZone() });
    await routeExternals(context, stub);
    // B01: a beta page keeps its settings under its namespace, so the seeded keys go there too
    await context.addInitScript(({ init, prefix }) => {
        for (const [k, v] of Object.entries(init)) localStorage.setItem(prefix + k, v);
        // Tests never open real prompts; confirm() answers yes, prompt() answers "test-pass".
        window.confirm = () => true;
        window.prompt = () => 'test-pass-1234';
        window.alert = () => {};
    }, { init: localStorageInit, prefix: keyPrefixFor(base) });
    if (!holdSends) await context.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => { if (typeof heldSend !== 'undefined') heldSend.HOLD_SECONDS = 0; });
    });
    if (initScript) await context.addInitScript(initScript);
    // Beta B12: a test may add its own routes (for example a changed copy of one app file) before the page loads
    if (beforeGoto) await beforeGoto(context);
    const page = await context.newPage();
    // Optional fixed wall-clock time (e.g. an evening in New York) for date tests
    if (clockTime) await page.clock.install({ time: new Date(clockTime) });
    const errors = [];
    const logs = [];
    page.on('pageerror', e => errors.push(String(e && e.message || e)));
    page.on('console', m => { logs.push(`${m.type()}: ${m.text()}`); });
    await page.goto(base, { waitUntil: 'load' });
    await waitForStartup(page);
    return { context, page, errors, logs, stub };
}

// Startup finishes by showing the PIN screen; wait for it, then unlock (tests only).
export async function waitForStartup(page) {
    // i562: if js/core/db.js threw (Dexie missing), `db` can never appear: say so plainly instead of
    // a bare "db is not defined"
    try {
        await page.waitForFunction(() => typeof db !== 'undefined' && db.isOpen && db.isOpen());
    } catch (e) {
        const dexie = await page.evaluate(() => typeof Dexie).catch(() => 'unknown');
        throw new Error(`start-up: the app's database never opened (typeof Dexie: ${dexie}): ${e.message}`);
    }
    await page.waitForFunction(() => { const s = document.getElementById('pin-lock-screen'); return s && s.style.display && s.style.display !== 'none'; }, null, { timeout: 15000 });
    await page.evaluate(() => pinLock.unlock());
    await page.waitForTimeout(300);
}

// Seeds a small fake dataset. Every name is invented.
export async function seedFakeData(page) {
    return page.evaluate(async () => {
        const now = new Date().toISOString();
        const year = await getActiveSchoolYear();
        const classId = await db.classes.add({ name: 'Test Engineering 1', color: '#3366cc', periods: [1], createdAt: now });
        await db.settings.put({ key: 'period-year-map', value: { 1: classId } });
        const names = [['Ada', 'Tester'], ['Liam', "O'Brien"], ['Maya', 'Sample'], ['Noah', 'Fixture']];
        const ids = [];
        for (let i = 0; i < names.length; i++) {
            const [firstName, lastName] = names[i];
            const id = await db.students.add({
                firstName, lastName, name: `${firstName} ${lastName}`, email: `${firstName.toLowerCase()}@example.test`,
                classId, status: 'active', anonId: `STU-TEST-${i + 1}`, createdAt: now, updatedAt: now,
                wildcatTeacher: 'Teacher', wildcatTeacherEmail: 'teacher@example.test'
            });
            ids.push(id);
            await db.enrollments.add({ studentId: id, period: '1', schoolYear: year, createdAt: now });
        }
        const teamId = await db.teams.add({ name: 'Test Team A', classId, period: '1', createdAt: now });
        for (const sid of ids.slice(0, 2)) await db.teamMembers.add({ teamId, studentId: sid });
        const today = getTodayString();
        const activityId = await db.activities.add({
            name: 'Test Activity 1', classId, startDate: today, endDate: today, status: 'active',
            scoringType: 'complete-incomplete', createdAt: now, updatedAt: now
        });
        const cp1 = await db.checkpoints.add({ activityId, number: 1, title: 'Test CP 1', createdAt: now });
        return { classId, studentIds: ids, teamId, activityId, checkpointIds: [cp1] };
    });
}

// --- Minimal test runner ---
export async function run(tests) {
    const { server, base } = await startServer();
    const browser = await launch();
    const only = process.argv.slice(2);
    // Beta B10 v2 (fix 15): CI runs the suite as two jobs, split by test name. SMOKE_SHARD=k/n runs the
    // tests whose name hashes (FNV-1a) to k of n; every test is in exactly one shard.
    const shard = /^(\d+)\/(\d+)$/.exec(process.env.SMOKE_SHARD || '');
    const inShard = name => {
        if (!shard) return true;
        let h = 0x811c9dc5;
        for (const ch of name) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
        return (h % Number(shard[2])) + 1 === Number(shard[1]);
    };
    if (shard) console.log(`Shard ${shard[1]} of ${shard[2]}: ${tests.filter(t => inShard(t.name)).length} of ${tests.length} tests`);
    let failed = 0, passed = 0, skipped = 0;
    for (const t of tests) {
        if (!inShard(t.name)) continue;
        if (only.length && !only.some(o => t.name.includes(o))) continue;
        if (t.skip) { skipped++; console.log(`SKIP  ${t.name} — ${t.skip}`); continue; }
        const started = nativeDate.now();   // I632: the real clock, whatever a test pins
        networkWatch.reset();
        unpkgGuard.reset();
        // I638: a request to unpkg.com fails the test whatever else happened; it is never a flake
        const unpkgFailure = () => unpkgGuard.hits.length ? 'unpkg guard (I638): this test asked unpkg.com: ' + [...new Set(unpkgGuard.hits)].slice(0, 5).join('; ') : '';
        try {
            await t.fn({ browser, base });
            unpinClock();
            if (unpkgFailure()) throw new Error(unpkgFailure());
            if (networkWatch.violations.length) throw new Error('network watch (B02): ' + [...new Set(networkWatch.violations)].slice(0, 5).join('; '));
            passed++; console.log(`PASS  ${t.name} (${nativeDate.now() - started} ms)`);
        } catch (e) {
            unpinClock();   // I632: the next test starts on the real clock
            const guard = unpkgFailure();
            const msg = String(e && e.stack || e);
            failed++; console.log(`FAIL  ${t.name}\n      ${(guard && !msg.includes(guard) ? guard + '\n' + msg : msg).split('\n').slice(0, 4).join('\n      ')}`);
        }
    }
    await browser.close(); server.close();
    console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
    process.exit(failed ? 1 : 0);
}

export function assert(cond, msg) { if (!cond) throw new Error(msg); }
