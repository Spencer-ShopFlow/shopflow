// ============================================
// STORAGE NAMES (Beta B01, item i576): the one helper every database, saved setting and cache
// goes through.
// Browsers keep IndexedDB, Local Storage, Session Storage and Cache Storage per ORIGIN, not per
// path, and the fork's staging site (/shopflow/) and the beta (/shopflow-beta/) share one origin.
// So every name is prefixed with the build's storage namespace (js/core/build.js):
//   databases      <namespace>_<name>     e.g. ShopFlowBeta_EngineeringSecondBrain
//   saved settings <namespace>:<key>      e.g. ShopFlowBeta:pin-hash
//   caches         <namespace>-<version>  e.g. ShopFlowBeta-esb-v138
// With the namespace '' every name is today's, unchanged.
// tests/static-checks.mjs fails if any other file touches localStorage, sessionStorage,
// indexedDB, caches or new Dexie( directly, so a later job cannot go around this file.
// Loaded by index.html (after build.js) and by the service worker (importScripts in sw.js).
// ============================================

const appStorage = (() => {
    const ns = SHOPFLOW_BUILD.storageNamespace;
    const KEY_PREFIX = ns ? ns + ':' : '';
    const DB_PREFIX = ns ? ns + '_' : '';
    const CACHE_PREFIX = ns ? ns + '-' : '';
    const g = (typeof self !== 'undefined') ? self : globalThis;

    // Local Storage or Session Storage, with this build's keys only. The area is looked up at
    // each call, so a browser that refuses storage throws exactly where today's code would.
    function area(name) {
        return Object.freeze({
            getItem(key) { return g[name].getItem(KEY_PREFIX + key); },
            setItem(key, value) { g[name].setItem(KEY_PREFIX + key, value); },
            removeItem(key) { g[name].removeItem(KEY_PREFIX + key); },
            // This namespace's keys, without the prefix (with no namespace: every key)
            keys() {
                const a = g[name];
                const out = [];
                for (let i = 0; i < a.length; i++) {
                    const k = a.key(i);
                    if (k !== null && k.startsWith(KEY_PREFIX)) out.push(k.slice(KEY_PREFIX.length));
                }
                return out;
            }
        });
    }

    // Cache Storage, by version name ('esb-v138'): only this namespace's caches are seen, opened,
    // matched or deleted. With no namespace it is today's behaviour: every cache of the origin.
    const cacheApi = Object.freeze({
        available() { return typeof g.caches !== 'undefined'; },
        fullName(version) { return CACHE_PREFIX + version; },
        async keys() {
            if (!this.available()) return [];
            const all = await g.caches.keys();
            return all.filter(k => k.startsWith(CACHE_PREFIX)).map(k => k.slice(CACHE_PREFIX.length));
        },
        open(version) { return g.caches.open(CACHE_PREFIX + version); },
        delete(version) { return g.caches.delete(CACHE_PREFIX + version); },
        async match(request) {
            if (!ns) return g.caches.match(request);
            for (const version of await this.keys()) {
                const hit = await (await g.caches.open(CACHE_PREFIX + version)).match(request);
                if (hit) return hit;
            }
            return undefined;
        }
    });

    return Object.freeze({
        namespace: ns,
        keyPrefix: KEY_PREFIX,
        dbPrefix: DB_PREFIX,
        cachePrefix: CACHE_PREFIX,
        local: area('localStorage'),
        session: area('sessionStorage'),
        caches: cacheApi,
        dbName(name) { return DB_PREFIX + name; },
        // The app's Dexie databases (js/core/db.js) are opened here and nowhere else
        newDexie(name) { return new Dexie(DB_PREFIX + name); }
    });
})();
