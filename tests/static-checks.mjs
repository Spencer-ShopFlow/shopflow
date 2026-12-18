// ============================================
// ShopFlow static checks (no browser, no dependencies)
// 1. Every method called on the app's global objects is defined somewhere.
// 2. Every local script and stylesheet in index.html is cached by the
//    service worker (sw.js LOCAL_FILES), and every cached file exists.
// Run: node tests/static-checks.mjs
// ============================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const jsFiles = [];
(function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) walk(rel); else if (e.name.endsWith('.js')) jsFiles.push(rel);
    }
})('js');

const sources = Object.fromEntries([...jsFiles, 'index.html'].map(f => [f, read(f)]));
const all = Object.values(sources).join('\n');
const problems = [];

// ---- 1. Calls to undefined methods ----
// Methods are defined as `name: function`, `name: async function`, `name(...) {`,
// `async name(...) {` or `obj.name = function`. Objects are `pages.x = {` or `const x = {`.
const definedMethods = new Set([
    ...[...all.matchAll(/^\s*(?:async\s+)?(\w+)\s*(?::\s*(?:async\s+)?(?:function|\()|\([^)]*\)\s*\{)/gm)].map(m => m[1]),
    ...[...all.matchAll(/\.(\w+)\s*=\s*(?:async\s+)?(?:function|\()/g)].map(m => m[1])
]);
const definedPages = new Set([...all.matchAll(/pages\.(\w+)\s*=\s*\{/g)].map(m => m[1]));
const OBJECTS = 'modals|ui|router|driveSync|driveSyncPull|autoBackup|pinLock|alertsEngine|autoTasks|globalSearch|exportReminder|identity|identityMigration|skillsMigration';
for (const [file, src] of Object.entries(sources)) {
    const lineOf = i => src.slice(0, i).split('\n').length;
    for (const m of src.matchAll(new RegExp(`\\b(pages\\.(\\w+)|${OBJECTS})\\.(\\w+)\\s*\\(`, 'g'))) {
        const [, obj, pageName, method] = m;
        // Calls guarded by a typeof check on the same line are allowed.
        if (isGuarded(src, lineOf(m.index), method)) continue;
        if (pageName && !definedPages.has(pageName)) problems.push(`${file}:${lineOf(m.index)} calls ${obj}.${method}() but pages.${pageName} is never defined`);
        else if (!pageName && !definedMethods.has(method)) problems.push(`${file}:${lineOf(m.index)} calls ${obj}.${method}() but ${method} is never defined`);
    }
}
// pages.dashboard.closeSidebar-style calls to functions that exist only as window globals.
for (const [file, src] of Object.entries(sources)) {
    for (const m of src.matchAll(/pages\.(\w+)\.(\w+)\s*\(/g)) {
        const [, pageName, method] = m;
        if (!definedPages.has(pageName)) continue;
        if (isGuarded(src, src.slice(0, m.index).split('\n').length, method)) continue;
        const block = extractObject(all, `pages.${pageName} = {`);
        const onPage = block && new RegExp(`^\\s*(?:async\\s+)?${method}\\s*(?::|\\()`, 'm').test(block);
        const assigned = new RegExp(`pages\\.${pageName}\\.${method}\\s*=`).test(all);
        if (!onPage && !assigned) problems.push(`${file}:${src.slice(0, m.index).split('\n').length} calls pages.${pageName}.${method}() but pages.${pageName} has no ${method}`);
    }
}
// A call is "guarded" when the same line or the two lines above test that the
// method exists first (typeof ... or `&& obj.method` inside an if).
function isGuarded(src, lineNo, method) {
    const lines = src.split('\n').slice(Math.max(0, lineNo - 3), lineNo);
    return lines.some(l => /\bif\s*\(|typeof/.test(l) && new RegExp(`\\.${method}\\b(?!\\s*\\()`).test(l));
}
function extractObject(text, opener) {
    const start = text.indexOf(opener);
    if (start < 0) return null;
    let depth = 0;
    for (let i = text.indexOf('{', start); i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1);
    }
    return null;
}

// ---- 2. Service worker cache list ----
const sw = read('sw.js');
const listed = new Set([...sw.slice(sw.indexOf('LOCAL_FILES')).split('];')[0].matchAll(/'\.\/([^']+)'/g)].map(m => m[1]));
const html = read('index.html');
const referenced = [
    ...[...html.matchAll(/<script\s+src="(?!https?:)([^"]+)"/g)].map(m => m[1]),
    ...[...html.matchAll(/<link\s+rel="stylesheet"\s+href="(?!https?:)([^"]+)"/g)].map(m => m[1])
];
for (const f of referenced) if (!listed.has(f)) problems.push(`index.html loads ${f}, but sw.js LOCAL_FILES doesn't cache it (offline launch would break)`);
for (const f of listed) if (!fs.existsSync(path.join(ROOT, f))) problems.push(`sw.js LOCAL_FILES lists ${f}, which doesn't exist`);

// R1: every self-hosted font (@font-face url in css/) exists and is cached by the service worker,
// and no font loads from outside the app (the app must launch offline).
for (const f of fs.readdirSync(path.join(ROOT, 'css')).filter(f => f.endsWith('.css'))) {
    const src = read(path.join('css', f));
    for (const m of src.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        for (const u of [...m[1].matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(x => x[1])) {
            if (/^(https?:)?\/\//.test(u)) { problems.push(`css/${f} @font-face loads ${u} from outside the app`); continue; }
            const rel = path.posix.normalize(path.posix.join('css', u));
            if (!fs.existsSync(path.join(ROOT, rel))) problems.push(`css/${f} @font-face points to ${rel}, which doesn't exist`);
            if (!listed.has(rel)) problems.push(`css/${f} @font-face file ${rel} is not in sw.js LOCAL_FILES`);
        }
    }
}
if (fs.existsSync(path.join(ROOT, 'fonts'))) {
    for (const f of fs.readdirSync(path.join(ROOT, 'fonts')).filter(f => /\.woff2?$/.test(f))) {
        if (!listed.has('fonts/' + f)) problems.push(`fonts/${f} is not in sw.js LOCAL_FILES`);
    }
}

// 2-04: every webhook call goes through webhookFetch (retry once, lost-reply message, banner).
// Only js/core/webhook.js calls fetch() itself.
for (const [file, src] of Object.entries(sources)) {
    if (file.replace(/\\/g, '/') === 'js/core/webhook.js' || !file.endsWith('.js')) continue;
    for (const m of src.matchAll(/(?<![\w.])fetch\(/g)) {
        problems.push(`${file}:${src.slice(0, m.index).split('\n').length} calls fetch() directly; use webhookFetch() (plan row 2-04)`);
    }
}

// ---- 6. Beta B02 (i577): nothing reaches the webhook or a Google host except through the one choke point ----
// (a) No network or send primitive anywhere in the app but js/core/webhook.js: fetch(, XMLHttpRequest,
//     sendBeacon, EventSource, WebSocket, a form's .submit(), a mailto: or Gmail compose link.
// (b) webhook.js calls fetch() exactly once, inside webhookFetch(), after the sending-off guard.
// (c) The allow-list is exactly the actions proven read-only in both webhook files (B02 report); adding
//     one is a deliberate change here too.
// sw.js is the service worker: it fetches only the app's own files and the two script libraries.
{
    const PRIMITIVES = /(?<![\w$.])fetch\(|\bXMLHttpRequest\b|\bsendBeacon\b|\bEventSource\b|\bWebSocket\b|\.submit\(\s*\)|mailto:|mail\.google\.com/g;
    for (const [file, src] of Object.entries(sources)) {
        if (file.replace(/\\/g, '/') === 'js/core/webhook.js') continue;
        for (const m of src.matchAll(PRIMITIVES)) {
            problems.push(`${file}:${src.slice(0, m.index).split('\n').length} has "${m[0]}" outside the webhook choke point (js/core/webhook.js); in the beta it would not be stopped (B02)`);
        }
    }
    const wh = (sources['js/core/webhook.js'] || '').replace(/\/\/[^\n]*/g, '');   // comments mention fetch() too
    const fetches = [...wh.matchAll(/(?<![\w$.])fetch\(/g)];
    const start = wh.indexOf('async function webhookFetch(');
    const body = start >= 0 ? wh.slice(start, wh.indexOf('\n}', start)) : '';
    const guard = body.search(/if \(!webhookSendingOn\(\) && !WEBHOOK_BETA_ALLOWED\.has\(action\)\) return betaSend\.stop\(/);
    const fetchAt = body.search(/(?<![\w$.])fetch\(/);
    if (fetches.length !== 1) problems.push(`js/core/webhook.js calls fetch() ${fetches.length} times; only webhookFetch() may (B02)`);
    if (guard < 0) problems.push('js/core/webhook.js: webhookFetch() has no sending-off guard (B02: with sending off, only the allow-list may reach Google)');
    else if (fetchAt < 0 || fetchAt < guard) problems.push('js/core/webhook.js: webhookFetch() calls fetch() before its sending-off guard (B02)');
    const allow = /const WEBHOOK_BETA_ALLOWED = new Set\(\[([\s\S]*?)\]\)/.exec(wh);
    const listed = allow ? [...allow[1].matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort().join() : '';
    const proven = ['check_form_submissions', 'list_classroom_courses', 'list_classroom_coursework', 'list_classroom_students', 'list_classroom_topics', 'load_from_drive'].join();
    if (listed !== proven) problems.push(`js/core/webhook.js: the beta allow-list is "${listed}", not the proven reads "${proven}" (B02)`);
    const sw = read('sw.js');
    if (/script\.google|googleapis|mailto:/.test(sw)) problems.push('sw.js names a Google script host or mailto: (B02: the service worker never sends)');
}

// ---- 4. P20 (plan row 3-24, design §8.2.3): the identity reference registry is complete ----
// A guard against forgetting, not a proof: it scans the source as text. Every property written with
// a record-id-like name must be in identity.REFS / TYPED / NESTED or in NOT_RECORD_IDS; every
// entityType / linkedEntityType literal in the type maps; every autoKey / alertKey template in
// KEYS; every settings key built from an id in SETTINGS_KEYS.
{
    const vm = await import('node:vm');
    const ctx = vm.createContext({});
    vm.runInContext(read('js/features/identity.js') + '\n;globalThis.__identity = identity;', ctx);
    const I = ctx.__identity;
    const known = new Set(I.NOT_RECORD_IDS);
    for (const fields of Object.values(I.REFS)) for (const f of Object.keys(fields)) known.add(f);
    for (const t of Object.values(I.TYPED)) known.add(t.idField);
    for (const specs of Object.values(I.NESTED)) for (const [spec] of specs) for (const seg of spec.split('.')) if (!/^\[\]|\{\}$/.test(seg)) known.add(seg);
    const types = new Set(Object.values(I.TYPED).flatMap(t => Object.keys(t.types)));
    const skip = new Set(['js/features/identity.js', 'js/features/identityMigration.js', 'js/features/skillsMigrationCrosswalk.js']);
    const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    for (const [file, raw] of Object.entries(sources)) {
        const f = file.replace(/\\/g, '/');
        if (!f.endsWith('.js') || skip.has(f)) continue;
        const src = strip(raw);
        const lineOf = i => src.slice(0, i).split('\n').length;
        for (const m of src.matchAll(/[{,]\s*(\w+(?:Id|Ids)|mergedInto|demonstratedIn)\s*:(?!:)/g)) {
            if (!known.has(m[1])) problems.push(`${f}:${lineOf(m.index)} writes "${m[1]}", which isn't in identity.REFS (or NOT_RECORD_IDS): the identity cutover wouldn't translate it`);
        }
        // Any property written from an `….id` expression (review of 5 Oct, finding 4)
        for (const m of src.matchAll(/[{,]\s*(\w+)\s*:\s*(?:parseInt\(|String\(|Number\()?[\w$]+(?:\.[\w$]+)*\.id\b(?!\s*[(\[.\w])/g)) {
            if (['id', 'uid'].includes(m[1])) continue;
            if (/defineProperty/.test(src.slice(src.lastIndexOf('\n', m.index), src.indexOf('\n', m.index)))) continue;
            if (!known.has(m[1])) problems.push(`${f}:${lineOf(m.index)} writes "${m[1]}" from an id, which isn't in identity.REFS (or NOT_RECORD_IDS)`);
        }
        // Per table, for literal writes: db.<table>.add/put/bulkAdd/bulkPut({…}) and update(id, {…})
        for (const m of src.matchAll(/db\.(\w+)\.(add|put|update|bulkAdd|bulkPut)\(/g)) {
            const table = m[1];
            if (!I.REFS[table] && !I.TYPED[table] && !I.NESTED[table] && !['events', 'classes', 'inventory', 'standards', 'scheduleConfig', 'teachers'].includes(table)) continue;
            const open = src.indexOf('{', m.index + m[0].length);
            const close = src.indexOf(')', m.index + m[0].length);
            if (open < 0 || (close >= 0 && close < open && m[2] !== 'update')) continue;
            if (m[2] === 'update' && src.slice(m.index + m[0].length, open).split(',').length > 2) continue;
            let depth = 0, end = open;
            for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
            const body = src.slice(open + 1, end);
            const props = []; let d = 0, start = 0;
            for (let i = 0; i <= body.length; i++) {
                const c = body[i];
                if (c === '{' || c === '[' || c === '(') d++; else if (c === '}' || c === ']' || c === ')') d--;
                else if ((c === ',' || i === body.length) && d === 0) { props.push(body.slice(start, i)); start = i + 1; }
            }
            const tableKnown = new Set([...I.NOT_RECORD_IDS, ...Object.keys(I.REFS[table] || {}), ...(I.TYPED[table] ? [I.TYPED[table].idField] : []),
                ...(I.NESTED[table] || []).map(([spec]) => spec.split('.')[0])]);
            for (const p of props) {
                const pm = /^\s*(\w+)\s*(?::\s*([\s\S]*))?$/.exec(p);
                if (!pm) continue;
                const [, name, val = name] = pm;
                const looksRef = /(?:Id|Ids)$|^mergedInto$|^demonstratedIn$/.test(name) || /\.id\b(?!\s*\()/.test(val);
                if (looksRef && !['id', 'uid'].includes(name) && !tableKnown.has(name)) problems.push(`${f}:${lineOf(m.index)} writes ${table}.${name}, which identity.REFS doesn't list for ${table}`);
            }
        }
        for (const m of src.matchAll(/\b(?:entityType|linkedEntityType)\s*:\s*'([^']+)'/g)) {
            if (!types.has(m[1])) problems.push(`${f}:${lineOf(m.index)} uses the entity type '${m[1]}', which isn't in identity.TYPED`);
        }
        for (const m of src.matchAll(/(?:addNote|loadNotes)\('([^']+)'/g)) {
            if (!types.has(m[1])) problems.push(`${f}:${lineOf(m.index)} uses the note type '${m[1]}', which isn't in identity.TYPED`);
        }
        // autoKey / alertKey templates (and the "key" variables autoTasks builds them in)
        const keyRe = f === 'js/features/autoTasks.js' ? /(?:autoKey|alertKey|absenceKey|const key)\s*[:=]\s*`([^`]*\$\{[^`]*)`/g : /(?:autoKey|alertKey)\s*[:=]\s*`([^`]*\$\{[^`]*)`/g;
        for (const m of src.matchAll(keyRe)) {
            const sample = m[1].replace(/\$\{[^}]*\}/g, '1');
            const field = /alertKey/.test(m[0]) ? 'alertKey' : 'autoKey';
            const spec = Object.values(I.KEYS).find(k => k.field === field);
            if (!spec.patterns.some(([re]) => re.test(sample))) problems.push(`${f}:${lineOf(m.index)} builds the ${field} \`${m[1]}\`, which no identity.KEYS pattern translates`);
        }
        // settings keys built from an id
        for (const m of src.matchAll(/db\.settings\.(?:get|put|delete)\(\s*(?:\{\s*key\s*:\s*)?(?:'([a-z-]+)'\s*\+|`([a-z-]+)\$\{)/g)) {
            const sample = (m[1] || m[2]) + '1';
            if (!I.SETTINGS_KEYS.some(([re]) => re.test(sample))) problems.push(`${f}:${lineOf(m.index)} builds the settings key "${m[1] || m[2]}…" from an id, which identity.SETTINGS_KEYS doesn't translate`);
        }
        for (const m of src.matchAll(/const\s+key\s*=\s*'([a-z-]+)'\s*\+/g)) {
            const sample = m[1] + '1';
            if (!I.SETTINGS_KEYS.some(([re]) => re.test(sample))) problems.push(`${f}:${lineOf(m.index)} builds the settings key "${m[1]}…" from an id, which identity.SETTINGS_KEYS doesn't translate`);
        }
    }
}

// ---- 5. Beta B01 (i576): every database, saved setting and cache goes through js/core/storage.js ----
// The staging site and the beta share one origin (one IndexedDB, one Local Storage, one Cache Storage),
// so every name must carry the build's namespace, and only the helper adds it. Any other file (the app's
// scripts, index.html's inline scripts and sw.js) touching localStorage, sessionStorage, indexedDB or
// caches, or calling new Dexie(, fails here. Comments and string text don't count.
{
    const HELPER = 'js/core/storage.js';
    // The code only: comments and the text of strings blanked out (a template's ${…} stays code)
    const codeOnly = src => {
        let out = '', i = 0;
        const stack = [];   // open template literals, each with its ${ } depth
        while (i < src.length) {
            const c = src[i], n = src[i + 1];
            const inTpl = stack.length && stack[stack.length - 1].depth === 0;
            if (inTpl) {
                if (c === '\\') { out += '  '; i += 2; continue; }
                if (c === '`') { stack.pop(); out += c; i++; continue; }
                if (c === '$' && n === '{') { stack[stack.length - 1].depth = 1; out += '${'; i += 2; continue; }
                out += c === '\n' ? '\n' : ' '; i++; continue;
            }
            if (stack.length && c === '{') stack[stack.length - 1].depth++;
            if (stack.length && c === '}') { stack[stack.length - 1].depth--; }
            if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++; } continue; }
            if (c === '/' && n === '*') { const end = src.indexOf('*/', i + 2); const stop = end < 0 ? src.length : end + 2; out += src.slice(i, stop).replace(/[^\n]/g, ' '); i = stop; continue; }
            if (c === "'" || c === '"') {
                out += c; i++;
                while (i < src.length && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') { out += ' '; i++; } out += ' '; i++; }
                out += src[i] || ''; i++; continue;
            }
            if (c === '`') { stack.push({ depth: 0 }); out += c; i++; continue; }
            out += c; i++;
        }
        return out;
    };
    const targets = { ...sources, 'sw.js': read('sw.js') };
    for (const [file, raw] of Object.entries(targets)) {
        const f = file.replace(/\\/g, '/');
        if (f === HELPER) continue;
        // index.html: its inline scripts only
        const parts = f.endsWith('.html')
            ? [...raw.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => ({ text: m[1], at: m.index + m[0].indexOf(m[1]) }))
            : [{ text: raw, at: 0 }];
        for (const part of parts) {
            const code = codeOnly(part.text);
            const lineOf = i => raw.slice(0, part.at + i).split('\n').length;
            for (const m of code.matchAll(/(?<![\w$.])(localStorage|sessionStorage|indexedDB|caches)(?![\w$])/g)) {
                problems.push(`${f}:${lineOf(m.index)} uses ${m[1]} directly; go through appStorage (js/core/storage.js) so the beta's names stay its own`);
            }
            for (const m of code.matchAll(/\bnew\s+Dexie\s*\(/g)) {
                problems.push(`${f}:${lineOf(m.index)} opens a database with new Dexie( directly; use appStorage.newDexie() (js/core/storage.js)`);
            }
        }
    }
}

const unique = [...new Set(problems)];
if (unique.length) { console.log(unique.map(p => 'FAIL  ' + p).join('\n')); console.log(`\n${unique.length} problem(s)`); process.exit(1); }
console.log('PASS  static checks: no undefined method calls; service-worker cache list complete; fonts self-hosted and cached; webhook calls use webhookFetch; identity registry complete; storage only through js/core/storage.js; nothing sends except through the webhook choke point');
