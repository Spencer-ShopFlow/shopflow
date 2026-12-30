// ----------------------------------------
// RELEASE CHECK (i304, roadmap q03)
// Records every table's count just before the update bar reloads the app, and again just after
// the reload, so Settings → Data can say line by line whether anything changed in the update.
// Table names and counts only, never names. Kept in this device's localStorage only: never
// synced, not in Export JSON or the Hub, no table of its own and no schema change.
// Beta B24 (i606; i529, Dec 17): a manual Record now line is never replaced by the update bar's
// automatic record. The automatic record is kept beside it (`auto`, in the same device-only
// 'release-check' entry). The manual line stays the Before line only when it counts: recorded on the
// version the update came from and after the last completed check (`lastAfterAt`); otherwise the
// automatic line is the Before line, as before B24, and the manual one is kept as `unused`.
// ----------------------------------------
const releaseCheck = {
    STORAGE_KEY: 'release-check',
    // Tables the app rebuilds by itself, so their counts can move across a reload
    EXPECTED_TO_CHANGE: ['activityLog', 'alerts'],
    // The longest the update bar waits for the counts before reloading anyway
    RECORD_TIMEOUT_MS: 3000,

    // The version this page was loaded with (the newest app cache when it started)
    _loadedVersion: null,

    _versions: async function() {
        try {
            const names = await appStorage.caches.keys();   // B01: this build's caches only
            return names.filter(n => /^esb-v\d+$/.test(n)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)));
        } catch (e) { return []; }   // caches unavailable (private mode)
    },

    _newestVersion: async function() {
        const v = await this._versions();
        return v.length ? v[v.length - 1] : 'unknown';
    },

    _read: function() {
        try {
            const raw = appStorage.local.getItem(this.STORAGE_KEY);
            const data = raw ? JSON.parse(raw) : null;
            return (data && typeof data === 'object') ? data : {};
        } catch (e) { return {}; }
    },

    _write: function(data) {
        try { appStorage.local.setItem(this.STORAGE_KEY, JSON.stringify(data)); return true; } catch (e) { return false; }
    },

    // The Data check's per-table counts (all records, deleted ones included). Reads only.
    countTables: async function() {
        if (!db.isOpen()) await db.open();
        const counts = {};
        for (const table of db.tables) counts[table.name] = await table.count();
        return counts;
    },

    _snapshot: async function(reason) {
        const loaded = this._loadedVersion || await this._newestVersion();
        const newest = await this._newestVersion();
        return {
            at: new Date().toISOString(),
            version: loaded,
            newVersion: newest !== loaded ? newest : null,
            reason,
            counts: await this.countTables()
        };
    },

    // B24: does a manual Before line count for this update? Only when it was recorded on the version
    // the update came from (the automatic line's old version) and after the last completed check.
    manualCounts: function(manual, auto, lastAfterAt) {
        if (!manual || manual.reason !== 'manual' || !auto) return false;
        if (manual.version !== auto.version) return false;
        if (lastAfterAt && !(Date.parse(manual.at) > Date.parse(lastAfterAt))) return false;
        return true;
    },

    // Called by the update bar (index.html, i255) once the unsaved-work check has passed and
    // sync has closed, just before the reload. Never holds the reload for long, never throws.
    recordBeforeReload: async function() {
        try {
            let timer;
            const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), this.RECORD_TIMEOUT_MS); });
            const auto = await Promise.race([this._snapshot('update'), timeout]);
            clearTimeout(timer);
            if (!auto) return false;
            // B24: a manual Record now line is never replaced; the automatic record goes beside it
            const prev = this._read();
            const lastAfterAt = (prev.after && prev.after.at) || prev.lastAfterAt || null;
            const manual = prev.before && prev.before.reason === 'manual' ? prev.before : null;
            if (this.manualCounts(manual, auto, lastAfterAt)) {
                return this._write({ before: manual, auto, after: null, pendingAfter: true, lastAfterAt });
            }
            const out = { before: auto, after: null, pendingAfter: true, lastAfterAt };
            if (manual) out.unused = manual;
            return this._write(out);
        } catch (e) {
            console.warn('Release check: could not record the counts before the reload', e);
            return false;
        }
    },

    // The "Record now" button: a manual check. The next start of the app records the after counts.
    recordNow: async function() {
        try {
            const before = await this._snapshot('manual');
            // B24: the last completed check's After time is kept, so a later update can tell whether this line counts
            const prev = this._read();
            const lastAfterAt = (prev.after && prev.after.at) || prev.lastAfterAt || null;
            if (!this._write({ before, after: null, pendingAfter: true, lastAfterAt })) throw new Error('localStorage unavailable');
            ui.showToast('Counts recorded (no names)', 'success');
        } catch (e) {
            console.error('Release check failed:', e);
            ui.showToast('Could not record the counts. Close and reopen the app, then try again.', 'warning');
        }
        await this.render();
    },

    // On start-up after a recording: the after counts, taken before the app's own start-up work
    recordAfterIfPending: async function() {
        const data = this._read();
        if (!data.pendingAfter || !data.before) return false;
        try {
            const counts = await this.countTables();
            data.after = { at: new Date().toISOString(), version: await this._newestVersion(), counts };
            data.pendingAfter = false;
            return this._write(data);
        } catch (e) {
            console.warn('Release check: could not record the counts after the reload', e);
            return false;
        }
    },

    // One line per table: before, after, and Same / Changed / Expected to change
    compare: function(beforeCounts, afterCounts) {
        const names = [...new Set([...Object.keys(beforeCounts || {}), ...Object.keys(afterCounts || {})])].sort((a, b) => a.localeCompare(b));
        return names.map(name => {
            const before = (beforeCounts && name in beforeCounts) ? beforeCounts[name] : null;
            const after = (afterCounts && name in afterCounts) ? afterCounts[name] : null;
            const result = this.EXPECTED_TO_CHANGE.includes(name) ? 'expected' : (before === after ? 'same' : 'changed');
            return { name, before, after, result };
        });
    },

    render: async function() {
        const body = document.getElementById('release-check-body');
        if (!body) return;
        const fmt = iso => {
            const d = new Date(iso);
            return isNaN(d) ? 'unknown time' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        };
        try {
            const data = this._read();
            if (!data.before || !data.before.counts) {
                body.innerHTML = '<p style="color: var(--color-text-tertiary);">Nothing recorded yet. The next update records the counts by itself, or tap Record now.</p>';
                return;
            }
            const before = data.before;
            const hasAfter = !!(data.after && data.after.counts);
            const afterCounts = hasAfter ? data.after.counts : await this.countTables();
            const rows = this.compare(before.counts, afterCounts);
            const changed = rows.filter(r => r.result === 'changed');
            const why = before.reason === 'update' ? 'recorded when the update bar reloaded the app' : 'recorded with Record now';
            const fromTo = before.newVersion ? `${before.version}, updating to ${before.newVersion}` : before.version;
            // B24: the automatic record beside a manual Before line, and a manual line that did not count
            const auto = data.auto && data.auto.at && before.reason === 'manual' ? data.auto : null;
            const autoLine = auto
                ? `<div><strong>Automatic:</strong> <span id="release-check-auto-meta">recorded when the update bar reloaded the app, ${escapeHtml(fmt(auto.at))}, ${escapeHtml(auto.version || 'unknown')} updating to ${escapeHtml(auto.newVersion || auto.version || 'unknown')}</span></div>`
                : '';
            const unused = data.unused && data.unused.at ? data.unused : null;
            const unusedLine = unused
                ? `<div><strong>Record now:</strong> <span id="release-check-unused-meta">Recorded ${escapeHtml(fmt(unused.at))} on ${escapeHtml(unused.version || 'unknown')}: not used</span></div>`
                : '';
            const afterLabel = hasAfter ? 'After' : 'Now';
            const afterLine = hasAfter
                ? `<div><strong>After:</strong> <span id="release-check-after-meta">${escapeHtml(fmt(data.after.at))} · ${escapeHtml(data.after.version || 'unknown')} · recorded when the app started again</span></div>`
                : '<div><strong>Now:</strong> <span id="release-check-after-meta">the counts at this moment (the app has not restarted since the recording)</span></div>';
            const word = { same: 'Same', changed: 'Changed', expected: 'Expected to change' };
            const colour = { same: 'var(--color-success)', changed: 'var(--color-error)', expected: 'var(--color-text-tertiary)' };
            const summary = changed.length === 0
                ? '<p id="release-check-summary" style="color: var(--color-success); font-weight: 600; font-size: var(--font-size-body-small);">Every line Same.</p>'
                : `<p id="release-check-summary" style="color: var(--color-error); font-weight: 600; font-size: var(--font-size-body-small);">Changed: ${changed.length} table${changed.length === 1 ? '' : 's'} (${escapeHtml(changed.map(r => r.name).join(', '))}). Check them before carrying on.</p>`;
            const num = n => (n === null || n === undefined) ? 'none' : n;
            body.innerHTML = `
                <div style="display: grid; gap: var(--space-xs); margin-bottom: var(--space-base); font-size: var(--font-size-body-small);">
                    <div><strong>Before:</strong> <span id="release-check-before-meta">${escapeHtml(fmt(before.at))} · ${escapeHtml(fromTo || 'unknown')} · ${why}</span></div>
                    ${autoLine}${unusedLine}
                    ${afterLine}
                </div>
                ${summary}
                <table class="data-check-table" style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">
                    <thead><tr style="text-align: left; border-bottom: 1px solid var(--color-border);">
                        <th style="padding: 4px 6px;">Table</th>
                        <th style="padding: 4px 6px; text-align: right;">Before</th>
                        <th style="padding: 4px 6px; text-align: right;">${afterLabel}</th>
                        <th style="padding: 4px 6px;">Result</th>
                    </tr></thead>
                    <tbody>
                        ${rows.map(r => `<tr data-table="${escapeHtml(r.name)}" data-result="${r.result}" style="border-bottom: 1px solid var(--color-border);">
                            <td style="padding: 4px 6px;">${escapeHtml(r.name)}</td>
                            <td class="release-check-before" style="padding: 4px 6px; text-align: right;">${num(r.before)}</td>
                            <td class="release-check-after" style="padding: 4px 6px; text-align: right;">${num(r.after)}</td>
                            <td class="release-check-result" style="padding: 4px 6px; color: ${colour[r.result]}; font-weight: 600;">${word[r.result]}</td>
                        </tr>`).join('')}
                    </tbody>
                </table>`;
        } catch (e) {
            console.error('Release check failed:', e);
            body.innerHTML = '<p style="color: var(--color-error);">Could not read the counts. Close and reopen the app, then try again.</p>';
        }
    }
};

// At start-up: note this page's version, then take the after counts if a recording is waiting
releaseCheck._newestVersion().then(v => { releaseCheck._loadedVersion = v; });
releaseCheck.recordAfterIfPending();
