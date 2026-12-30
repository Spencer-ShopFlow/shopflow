// ============================================
// SERVICE WORKER — ShopFlow for Teachers
// Caches external scripts for offline use.
// Update CACHE_VERSION when deploying changes.
// ============================================

const CACHE_VERSION = 'esb-v147';

// Beta B01 (i576): the build's settings and the storage-name helper. Every cache this worker
// opens, matches or deletes is this build's own (the beta's names start with its namespace),
// because the fork's staging site and the beta share one origin and so one Cache Storage.
importScripts('./js/core/build.js', './js/core/storage.js');

// Beta I609 (i609): none. Dexie is carried inside the app (./vendor/dexie-4.0.8.js, in the local list below), so the
// app loads nothing from outside; static check 10 fails any http(s) script.
const EXTERNAL_SCRIPTS = [];

const LOCAL_FILES = [
    './js/core/build.js',
    './js/core/storage.js',
    './js/core/appIdentity.js',
    './vendor/dexie-4.0.8.js',
    './index.html',
    './sw.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png',
    './manifest-beta.json',
    './icons/beta-192.png',
    './icons/beta-512.png',
    './css/tokens.css',
    './css/base.css',
    './css/layout.css',
    './css/components.css',
    './css/pages.css',
    './css/responsive.css',
    './css/utilities.css',
    './css/blocks.css',
    './css/home.css',
    './css/settings.css',
    './css/course.css',
    './css/calendar-tasks.css',
    './fonts/dm-sans-latin-500-800.woff2',
    './js/ui/icons.js',
    './js/ui/blocks.js',
    './js/ui/sendWords.js',
    './js/ui/menu.js',
    './js/core/constants.js',
    './js/core/utils.js',
    './js/core/state.js',
    './js/core/db.js',
    './js/core/webhook.js',
    './js/core/betaSend.js',
    './js/core/heldSend.js',
    './js/features/people.js',
    './js/core/router.js',
    './js/ui/toasts.js',
    './js/ui/modals.js',
    './js/ui/charts.js',
    './js/ui/guards.js',
    './js/features/identity.js',
    './js/features/driveSync.js',    
    './js/features/betaSample.js',
    './js/features/betaCopy.js',
    './js/features/skillsMigrationCrosswalk.js',
    './js/features/skillsMigration.js',
    './js/features/identityMigration.js',
    './js/features/formImport.js',
    './js/features/masteryEngine.js',
    './js/features/progressbookExport.js',
    './js/data/skillLevelAnchors.js',
    './js/features/progressReport.js',
    './js/features/contractReport.js',
    './js/features/skillsSummary.js',
    './js/features/pinLock.js',
    './js/features/releaseCheck.js',
    './js/features/exportManager.js',
    './js/features/autoTasks.js',
    './js/features/appFeatures.js',
    './js/features/hubSync.js',
    './js/features/ratingsExport.js',
    './js/features/behindList.js',
    './js/features/dashKeepers.js',
    './js/features/studentAlerts.js',
    './js/features/studentPage.js',
    './js/features/endClassKeepers.js',
    './js/features/attendanceEmails.js',
    './js/features/teamFlags.js',
    './js/features/courseData.js',
    './js/features/pacePatterns.js',
    './js/features/endClassSheet.js',
    './js/features/printouts.js',
    './js/pages/dashboard.js',
    './js/pages/home.js',
    './js/pages/students.js',
    './js/pages/attendance.js',
    './js/pages/teams.js',
    './js/pages/activities.js',
    './js/pages/activityDetail.js',
    './js/pages/checkpoint.js',
    './js/pages/settings.js',
    './js/pages/skills.js',
    './js/pages/misc.js',
    './js/pages/calendar.js',
    './js/pages/tasks.js',
    './js/pages/course.js',
    './js/pages/courseSkills.js',
    './js/init.js',
];

// On install — cache all external scripts
self.addEventListener('install', event => {
    event.waitUntil(
        appStorage.caches.open(CACHE_VERSION).then(async cache => {
            // Cache external scripts (best effort — may fail if offline on first load)
            await Promise.allSettled(
                EXTERNAL_SCRIPTS.map(url =>
                    fetch(url, { mode: 'cors' })
                        .then(response => {
                            if (response.ok) return cache.put(url, response);
                        })
                        .catch(err => console.warn(`SW: Failed to cache ${url}`, err))
                )
            );
            // Cache local files (always available)
            await Promise.allSettled(
                LOCAL_FILES.map(url =>
                    fetch(url)
                        .then(response => {
                            if (response.ok) return cache.put(url, response);
                        })
                        .catch(err => console.warn(`SW: Failed to cache local file ${url}`, err))
                )
            );
            // B2W (i615): the bare folder (the scope, e.g. /shopflow-beta/, the manifest's start_url) is
            // index.html too, so a home-screen launch with no network still opens
            const index = await cache.match('./index.html');
            if (index) await cache.put(self.registration.scope, index);
        }).then(() => self.skipWaiting())
    );
});

// On activate — delete this build's old caches. B01: only this build's (appStorage.caches sees
// only caches named with this build's namespace), never another app's on the same origin.
self.addEventListener('activate', event => {
    event.waitUntil(
        appStorage.caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key !== CACHE_VERSION)
                    .map(key => appStorage.caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

// Allow the page to trigger skipWaiting when user taps "reload"
self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

// On fetch — serve external scripts from cache, fall back to network
self.addEventListener('fetch', event => {
    const url = event.request.url;

    // Don't intercept POST requests (webhook calls to Google Apps Script, etc.)
    if (event.request.method !== 'GET') return;
    // Only intercept our known external scripts
    if (EXTERNAL_SCRIPTS.some(script => url.startsWith(script.split('?')[0]))) {
        event.respondWith(
            appStorage.caches.match(event.request).then(cached => {
                if (cached) {
                    // Serve from cache, refresh in background
                    fetch(event.request)
                        .then(response => {
                            if (response && response.ok) {
                                appStorage.caches.open(CACHE_VERSION)
                                    .then(cache => cache.put(event.request, response));
                            }
                        })
                        .catch(() => {}); // Silent fail — we already have a cached copy
                    return cached;
                }
                // Not in cache — try network, and keep a copy. B01: another app on this origin (the
                // staging site's worker) may have deleted this build's caches; this puts the file
                // back on the next online open, so opening offline works again.
                return fetch(event.request).then(response => {
                    if (response && response.ok) {
                        const respClone = response.clone();
                        appStorage.caches.open(CACHE_VERSION)
                            .then(cache => cache.put(event.request, respClone));
                    }
                    return response;
                }).catch(() => {
                    console.warn('SW: Offline and no cache for', url);
                });
            })
        );
        return;
    }

    const requestUrl = new URL(event.request.url);

    // B2W (i615): a navigation to the bare folder (the scope): network first, keeping its copy fresh;
    // offline, the copy stored at install (index.html)
    const scopeUrl = new URL(self.registration.scope);
    if (event.request.mode === 'navigate' && requestUrl.origin === scopeUrl.origin && requestUrl.pathname === scopeUrl.pathname) {
        event.respondWith(
            fetch(event.request)
                .then(response => {
                    if (response && response.ok && !response.redirected) {
                        const respClone = response.clone();
                        appStorage.caches.open(CACHE_VERSION)
                            .then(cache => cache.put(scopeUrl.href, respClone));
                    }
                    return response;
                })
                .catch(async () => (await appStorage.caches.match(scopeUrl.href))
                    || appStorage.caches.match(new URL('index.html', scopeUrl).href))
        );
        return;
    }

    // For local files — network first, update cache in background
    if (LOCAL_FILES.some(f => requestUrl.pathname.endsWith(f.replace('./', '')))) {
        const reqClone = event.request.clone();
        event.respondWith(
            fetch(event.request)
                .then(response => {
                    if (response && response.ok) {
                        const respClone = response.clone();
                        appStorage.caches.open(CACHE_VERSION)
                            .then(cache => cache.put(reqClone, respClone));
                    }
                    return response;
                })
                .catch(() => appStorage.caches.match(event.request))
        );
        return;
    }

    // For everything else — network first, fall back to cache
    event.respondWith(
        fetch(event.request).catch(() => appStorage.caches.match(event.request))
    );
});
