// ============================================
// COPY IN, REFRESH AND SAMPLE DATA (Beta B03, item i578; build plan 2.3 and 2.5)
// Only in the beta (SHOPFLOW_BUILD.app.isBeta). With today's settings nothing here runs and the
// Settings > Beta card that calls it is hidden.
//
// The beta works on a COPY of her data and never writes it back:
//   - Copy in my data (the Drive route): one load_from_drive read from her webhook, decrypted here.
//     The webhook returns the OTHER device's sync file (P29h, load_from_drive handler from line 1576:
//     `var otherDevice = data.requestingDevice === 'iPad' ? 'PC' : 'iPad'` at line 1593 and the file
//     name at 1594; the i436 file has the same two lines at 1594-1595). So for "PC file" the beta
//     sends requestingDevice "iPad", and for "iPad file" it sends "PC".
//   - Import a backup file (the file route, the fallback): a Backup & Export file from her live app.
//   - Load sample data: made-up data (js/features/betaSample.js).
// Every route checks the file first (reply, size, decryption, format), and only a file that passes
// reaches the replace, which is one all-or-nothing Dexie transaction (today's Replace All). A failed
// check replaces nothing.
// The webhook address, token and sync phrase she types are kept in the beta's own saved settings on
// that device (beta-copy-*: never the app's webhook_* or drive-sync-* keys, so no other part of the
// app can use them to send). Auto-Sync stays off and disabled in the beta (enforceSyncOff), there is
// no pull on open, Sync Now opens Refresh (js/features/driveSync.js), and no copy or import takes a
// sync target from the file. Every upload path is stopped by B02's choke point (js/core/webhook.js).
// The beta stamp: the copy's sync-epoch row gets a "+beta" suffix after its id (an identity epoch
// still starts identity-uid-, so uid mode is kept) and a separate `beta` field with the copy's
// details. Her live app compares whole epochs, so it refuses to merge or pull anything the beta makes.
// ============================================

const betaCopy = {
    KEYS: { url: 'beta-copy-webhook', token: 'beta-copy-token', phrase: 'beta-copy-phrase', file: 'beta-copy-file' },
    STAMP: '+beta',
    // Tables never counted or replaced as her data (device-only, as in Drive sync)
    LOCAL_TABLES: ['activityLog', 'alerts'],

    isBeta() { return typeof SHOPFLOW_BUILD !== 'undefined' && !!SHOPFLOW_BUILD.app.isBeta; },

    // The device name load_from_drive needs for the file she picked (see the head of this file)
    requestingDeviceFor(file) { return file === 'PC' ? 'iPad' : 'PC'; },

    // ── Auto-Sync is off in the beta, always ──
    enforceSyncOff() {
        if (!this.isBeta()) return;
        // Off is anything but 'true' (driveSync reads === 'true'), so a beta that never had it on keeps no key
        try {
            if (appStorage.local.getItem('drive-sync-enabled') === 'true') appStorage.local.setItem('drive-sync-enabled', 'false');
        } catch (e) { /* storage refused: nothing can be on either */ }
    },

    // ── The stamp ──
    stampEpochId(id) {
        if (typeof id !== 'string' || !id) return id;
        const bare = id.replace(/\/f2$/, '');
        return bare.endsWith(this.STAMP) ? bare : bare + this.STAMP;
    },
    isStamped(id) { return typeof id === 'string' && id.replace(/\/f2$/, '').endsWith(this.STAMP); },

    // Settings rows as stored in the beta: the epoch row stamped, the copy's details in its `beta` field
    stampSettings(rows, meta) {
        const list = Array.isArray(rows) ? rows.slice() : [];
        const i = list.findIndex(r => r && r.key === 'sync-epoch');
        const prev = i >= 0 && list[i].value && typeof list[i].value === 'object' ? list[i].value : { id: null };
        const beta = { copiedAt: meta.copiedAt, route: meta.route, file: meta.file || null, fileTime: meta.fileTime || null, sourceEpoch: (prev.id || null) };
        const row = { ...(i >= 0 ? list[i] : { key: 'sync-epoch' }), value: { ...prev, id: this.stampEpochId(prev.id) || null, beta }, updatedAt: meta.copiedAt };
        if (i >= 0) list[i] = row; else list.push(row);
        return list;
    },

    async info() {
        const row = await db.settings.get('sync-epoch');
        return (row && row.value && row.value.beta) || null;
    },

    // ── Checking a file before anything is replaced ──
    // Returns a plain one-line problem, or null when the data can be copied in
    checkFormat(data) {
        if (typeof data !== 'object' || data === null || Array.isArray(data)) return 'The file is not a ShopFlow backup.';
        for (const table of db.tables) {
            const v = data[table.name];
            if (v === undefined) continue;
            if (!Array.isArray(v)) return `The file's ${table.name} is not a list of records.`;
            if (v.some(r => typeof r !== 'object' || r === null || Array.isArray(r))) return `The file's ${table.name} holds something that is not a record.`;
        }
        const missing = settings_IMPORT_CORE_TABLES().filter(t => !Array.isArray(data[t]));
        if (missing.length) return `The file has no ${missing.join(', ')}, so it is not a full copy.`;
        if (typeof data.schemaVersion !== 'number' || data.schemaVersion < 1) return 'The file does not say which version of ShopFlow made it.';
        if (data.schemaVersion > db.verno) return `The file was made by a newer ShopFlow (database version ${data.schemaVersion}; the beta reads ${db.verno}).`;
        if (data.syncFormat !== undefined && data.syncFormat !== identity.FORMAT) return `The file is in sync format ${data.syncFormat}; the beta reads format ${identity.FORMAT}.`;
        return null;
    },

    // Decrypts and checks the text of a sync file or backup file. Throws an Error whose message is the
    // one plain line she sees; never returns bad data.
    async readText(text, phrase) {
        if (typeof text !== 'string' || !text.trim()) throw new Error('The file was empty. Nothing was changed.');
        let plain = text;
        let parsed;
        try { parsed = JSON.parse(text); } catch (e) { throw new Error('The file is cut off or is not a ShopFlow file. Nothing was changed.'); }
        if (parsed && parsed.isEncrypted) {
            if (!phrase) throw new Error('This file is locked: type its password or sync phrase. Nothing was changed.');
            try {
                plain = await secureStorage.decrypt(text, phrase);
            } catch (e) {
                if (e && e.newerFormat) throw new Error(secureStorage.NEWER_FORMAT_MESSAGE);
                throw new Error('The file would not unlock: check the sync phrase or password. Nothing was changed.');
            }
        }
        let data;
        try { data = JSON.parse(plain); } catch (e) { throw new Error('The file is cut off or is not a ShopFlow file. Nothing was changed.'); }
        const problem = this.checkFormat(data);
        if (problem) throw new Error(problem + ' Nothing was changed.');
        return data;
    },

    // ── The one replace (today's Replace All, in one transaction) ──
    // Every table but the activity log is cleared and refilled; the settings rows are stamped; in
    // uid mode the database gets a new id space, as Replace All does. If the app closes or anything
    // throws before the transaction commits, nothing changes.
    replacing: false,
    async replace(data, meta) {
        const copiedAt = new Date().toISOString();
        const m = { ...meta, copiedAt };
        this.replacing = true;
        try {
            await db.transaction('rw', db.tables, async () => {
                syncHooks.markBulk();
                for (const table of db.tables) {
                    if (table.name === 'activityLog') continue;
                    await table.clear();
                    let rows = Array.isArray(data[table.name]) ? data[table.name] : [];
                    if (table.name === 'settings') rows = this.stampSettings(identity.stripEpochRow(rows), m);
                    if (rows.length) await table.bulkAdd(rows);
                    if (this._testHook) await this._testHook(table.name);
                }
                if (identity.isUidEpoch(syncEpochOf(data))) await db.settings.put({ key: identity.SPACE_KEY, value: identity.newSpaceToken() });
            });
        } finally { this.replacing = false; }
        this.enforceSyncOff();
        driveSync._dirty = false;
        return m;
    },

    // ── The Drive route ──
    secrets() {
        return { url: appStorage.local.getItem(this.KEYS.url) || '', token: appStorage.local.getItem(this.KEYS.token) || '', phrase: appStorage.local.getItem(this.KEYS.phrase) || '' };
    },
    saveSecrets(url, token, phrase) {
        if (url) appStorage.local.setItem(this.KEYS.url, url.trim());
        if (token) appStorage.local.setItem(this.KEYS.token, token.trim());
        if (phrase) appStorage.local.setItem(this.KEYS.phrase, phrase);
    },

    // Asks the webhook for the sync file of the device she picked ('PC' or 'iPad'), and checks it.
    // Returns { data, fileTime }; throws with her one-line message.
    async download(file) {
        const s = this.secrets();
        if (!s.url || !s.token || !s.phrase) throw new Error('Type the webhook address, token and sync phrase first. Nothing was changed.');
        if (!/^https:\/\//.test(s.url)) throw new Error('The webhook address must start with https://. Nothing was changed.');
        let result;
        try {
            const response = await syncFetch(s.url, {
                method: 'POST',
                body: JSON.stringify({ action: 'load_from_drive', token: s.token, requestingDevice: this.requestingDeviceFor(file) })
            });
            const text = await response.text();
            try { result = JSON.parse(text); } catch (e) { throw new Error('The webhook\'s reply was cut off. Nothing was changed.'); }
        } catch (e) {
            if (e && /Nothing was changed/.test(e.message)) throw e;
            throw new Error('The webhook did not answer. Check the connection and try again. Nothing was changed.');
        }
        if (!result || result.status === 'no_data') throw new Error(`There is no ${file} file on Drive yet. Press Sync Now in your live app on the ${file} first. Nothing was changed.`);
        if (result.status !== 'success') throw new Error(`The webhook said: ${String(result.message || 'error').slice(0, 160)}. Nothing was changed.`);
        if (typeof result.encryptedData !== 'string' || !result.encryptedData) throw new Error('The webhook sent an empty file. Nothing was changed.');
        const data = await this.readText(result.encryptedData, s.phrase);
        return { data, fileTime: result.timestamp || data.exportDate || null };
    },

    // ── What she presses ──
    _busy: false,
    async run(label, getData) {
        if (this._busy) return null;
        this._busy = true;
        this.status('Working…', 'info');
        try {
            const { data, meta } = await getData();
            const done = await this.replace(data, meta);
            await this.renderPanel();
            await pages.settings.renderDataCheck();
            // The Data check's counts, here too, to compare with her live app's Data check (map row #264)
            const counts = document.getElementById('beta-copy-counts');
            if (counts) counts.textContent = String(pages.settings._dataCheckText || '').split('\n').filter(l => /^\w+: \d+/.test(l) || /^Total in synced tables/.test(l)).join('\n');
            this.status(this.copiedLine(done), 'success');
            ui.showToast(label + ': done', 'success');
            return done;
        } catch (e) {
            const msg = (e && e.message) || 'Something went wrong. Nothing was changed.';
            this.status(/Nothing was changed/.test(msg) ? msg : msg + ' Nothing was changed.', 'error');
            return null;
        } finally { this._busy = false; }
    },

    async copyIn(file) {
        file = file === 'iPad' ? 'iPad' : 'PC';
        const url = document.getElementById('beta-copy-url'), token = document.getElementById('beta-copy-token'), phrase = document.getElementById('beta-copy-phrase');
        if (url || token || phrase) {
            this.saveSecrets(url && url.value, token && token.value, phrase && phrase.value);
            for (const el of [url, token, phrase]) if (el) el.value = '';
        }
        appStorage.local.setItem(this.KEYS.file, file);
        return this.run('Copy in', async () => {
            const { data, fileTime } = await this.download(file);
            return { data, meta: { route: 'drive', file, fileTime } };
        });
    },

    async importFile(event) {
        const input = event && event.target;
        const f = input && input.files && input.files[0];
        if (!f) return null;
        const phraseEl = document.getElementById('beta-file-password');
        const password = phraseEl && phraseEl.value ? phraseEl.value : prompt('Enter the password of this backup file:');
        if (phraseEl) phraseEl.value = '';
        try {
            return await this.run('Import a backup file', async () => {
                const text = await f.text();
                const data = await this.readText(text, password);
                return { data, meta: { route: 'file', file: 'backup', fileTime: data.exportDate || null } };
            });
        } finally { input.value = ''; }
    },

    async loadSample() {
        if ((await db.students.count()) > 0 && !confirm('Load sample data? This replaces everything in the beta with made-up data.')) return null;
        return this.run('Load sample data', async () => {
            const data = this.sampleData(getTodayString());
            return { data, meta: { route: 'sample', file: 'sample', fileTime: data.exportDate } };
        });
    },

    sampleData(today) {
        const data = betaSample.build(today);
        const known = new Set(db.tables.map(t => t.name));
        for (const k of Object.keys(data)) if (Array.isArray(data[k]) && !known.has(k)) delete data[k];
        data.schemaVersion = db.verno;
        return data;
    },

    // ── Refresh (plan 2.5) ──
    // n = records in her data tables created or changed after the copy's time (by their createdAt or
    // updatedAt; every save in the app sets them, js/features/driveSync.js syncHooks), plus records
    // marked deleted after it. Device-only tables (activity log, alerts), settings and the app's own
    // automatic tasks are not counted; a record removed outright (not marked deleted) is not counted.
    async changesSince() {
        const info = await this.info();
        if (!info || !info.copiedAt) return 0;
        const t = info.copiedAt;
        let n = 0;
        for (const table of db.tables) {
            if (this.LOCAL_TABLES.includes(table.name) || table.name === 'settings') continue;
            // the app's own automatic tasks (js/features/autoTasks.js) are not her changes
            n += await table.filter(r => !!r && !(table.name === 'tasks' && r.type === 'auto') && (String(r.updatedAt || '') > t || String(r.createdAt || '') > t || String(r.deletedAt || '') > t)).count();
        }
        return n;
    },

    async openRefresh() {
        const info = await this.info();
        const sheet = document.getElementById('beta-refresh-sheet');
        if (!sheet) return;
        if (!info || info.route !== 'drive') {
            this.status('Refresh needs a copy from Drive first: use Copy in my data.', 'error');
            this.showBetaTab();
            return;
        }
        const n = await this.changesSince();
        document.getElementById('beta-refresh-text').textContent =
            `This replaces everything in the beta, including the ${n} change${n === 1 ? '' : 's'} you made here. Accommodation flags saved on this device stay.`;
        document.getElementById('beta-refresh-count').textContent = String(n);
        sheet.hidden = false;
        this.showBetaTab();
    },
    cancelRefresh() {
        const sheet = document.getElementById('beta-refresh-sheet');
        if (sheet) sheet.hidden = true;
    },
    async confirmRefresh() {
        this.cancelRefresh();
        const info = await this.info();
        return this.copyIn((info && info.file) || appStorage.local.getItem(this.KEYS.file) || 'PC');
    },

    // ── The panel in Settings > Beta ──
    showBetaTab() {
        if (typeof router === 'undefined' || typeof pages === 'undefined') return;
        if (typeof state !== 'undefined' && state.currentPage !== 'settings') router.navigate('settings');
        // Beta B24: B23's grouped menu has no tab buttons; open the Beta section itself
        pages.settings.openSection('beta');
    },

    status(text, kind) {
        const el = document.getElementById('beta-copy-status');
        if (!el) return;
        el.textContent = text;
        el.style.color = kind === 'error' ? 'var(--color-error)' : kind === 'success' ? 'var(--color-success)' : '';
    },

    fmt(iso) {
        if (!iso) return 'an unknown time';
        const d = new Date(iso);
        return isNaN(d) ? 'an unknown time' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    },

    copiedLine(info) {
        if (!info) return 'No copy yet: the beta has its own empty data.';
        if (info.route === 'sample') return `Sample data (made up), loaded ${this.fmt(info.copiedAt)}.`;
        if (info.route === 'file') return `Copied from a backup file of ${this.fmt(info.fileTime)}.`;
        if (info.route === 'import') return `Imported with Import JSON (Replace All), ${this.fmt(info.copiedAt)}.`;
        return `Copied from the ${info.file} file of ${this.fmt(info.fileTime)}.`;
    },

    async renderPanel() {
        if (!this.isBeta()) return;
        const card = document.getElementById('beta-copy-card');
        if (!card) return;
        const info = await this.info();
        const line = document.getElementById('beta-copied-from');
        if (line) line.textContent = this.copiedLine(info);
        const s = this.secrets();
        const saved = document.getElementById('beta-copy-secrets-saved');
        if (saved) saved.textContent = (s.url && s.token && s.phrase) ? 'Saved on this device (the beta only).' : 'Not saved yet.';
        const pick = document.getElementById('beta-copy-file');
        if (pick && !pick.dataset.touched) pick.value = appStorage.local.getItem(this.KEYS.file) || syncThisDevice();
        const refreshBtn = document.getElementById('beta-refresh-btn');
        if (refreshBtn) refreshBtn.disabled = !(info && info.route === 'drive');
        card.hidden = false;   // shown once its fields are set
        await this.renderStorage();
    },

    // Sizes only: what the browser says this site uses, and each database's size as JSON text
    async storageReport() {
        const out = { usage: null, quota: null, databases: {} };
        try {
            if (navigator.storage && navigator.storage.estimate) {
                const e = await navigator.storage.estimate();
                out.usage = e.usage; out.quota = e.quota;
            }
        } catch (e) { /* not available */ }
        const size = async dexie => {
            let n = 0;
            for (const t of dexie.tables) {
                await t.each(r => { n += JSON.stringify(r).length; });
            }
            return n;
        };
        try { out.databases[db.name] = await size(db); } catch (e) { /* skip */ }
        try { out.databases[backupDb.name] = await size(backupDb); } catch (e) { /* skip */ }
        return out;
    },
    bytes(n) {
        if (typeof n !== 'number') return 'unknown';
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
        return (n / 1024 / 1024).toFixed(1) + ' MB';
    },
    async renderStorage() {
        const el = document.getElementById('beta-storage');
        if (!el) return;
        const r = await this.storageReport();
        const dbs = Object.entries(r.databases).map(([k, v]) => `${k.replace(/^ShopFlowBeta_/, '')}: about ${this.bytes(v)}`).join(' · ');
        el.textContent = `This site uses ${this.bytes(r.usage)} of ${this.bytes(r.quota)} on this device (her live app and the beta together). The beta's databases: ${dbs}.`;
    }
};

// The core tables a full copy must have (the same list Replace All needs)
function settings_IMPORT_CORE_TABLES() {
    return (typeof pages !== 'undefined' && pages.settings && pages.settings._IMPORT_CORE_TABLES) || ['students', 'classes', 'activities'];
}

betaCopy.enforceSyncOff();
