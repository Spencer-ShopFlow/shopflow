// ============================================
// APP INITIALIZATION
// ============================================

//Encryption of data storage
const secureStorage = {
    // i239: the sync uploads write the encrypted bytes as base64 ("compact"). The old form writes
    // each byte as a JSON number (about 3.6 characters a byte), which took both devices' uploads to
    // Google's 50 MB limit. Export JSON keeps the old form, so any version can import an export.
    // decrypt reads both forms.
    NEWER_FORMAT_MESSAGE: "The other device's Drive copy was saved by a newer ShopFlow. Close and reopen ShopFlow on this device so it updates, then try again. Nothing was changed.",

    _toBase64(bytes) {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
            s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(s);
    },

    _fromBase64(text) {
        const s = atob(text);
        const out = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
        return out;
    },

    // options.compact: the base64 form (sync uploads only)
    async encrypt(text, password, options) {
        const enc = new TextEncoder();
        const salt = window.crypto.getRandomValues(new Uint8Array(16));
        const iv = window.crypto.getRandomValues(new Uint8Array(12));
        
        const keyMaterial = await window.crypto.subtle.importKey(
            "raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveKey"]
        );
        const key = await window.crypto.subtle.deriveKey(
            { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
            keyMaterial, { name: "AES-GCM", length: 256 }, false, ["encrypt"]
        );
        
        const encrypted = await window.crypto.subtle.encrypt(
            { name: "AES-GCM", iv: iv }, key, enc.encode(text)
        );
        
        // Return a package with the locked data and the "keyholes" (salt & iv) needed to unlock it
        if (options && options.compact) {
            return JSON.stringify({
                isEncrypted: true,
                encoding: 'base64',
                salt: secureStorage._toBase64(salt),
                iv: secureStorage._toBase64(iv),
                data: secureStorage._toBase64(new Uint8Array(encrypted))
            });
        }
        return JSON.stringify({
            isEncrypted: true,
            salt: Array.from(salt),
            iv: Array.from(iv),
            data: Array.from(new Uint8Array(encrypted))
        });
    },

    async decrypt(jsonString, password) {
        const parsed = JSON.parse(jsonString);
        
        // If it's an old, unencrypted backup, just return the data normally
        if (!parsed.isEncrypted) return jsonString; 
        
        let salt, iv, data;
        if (parsed.encoding === undefined) {
            salt = new Uint8Array(parsed.salt);
            iv = new Uint8Array(parsed.iv);
            data = new Uint8Array(parsed.data);
        } else if (parsed.encoding === 'base64') {
            salt = secureStorage._fromBase64(parsed.salt);
            iv = secureStorage._fromBase64(parsed.iv);
            data = secureStorage._fromBase64(parsed.data);
        } else {
            // A form a newer ShopFlow wrote: say so, rather than blame the password
            const err = new Error('Unknown encrypted form: ' + parsed.encoding);
            err.newerFormat = true;
            throw err;
        }
        
        const enc = new TextEncoder();
        const keyMaterial = await window.crypto.subtle.importKey(
            "raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveKey"]
        );
        const key = await window.crypto.subtle.deriveKey(
            { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
            keyMaterial, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
        );
        
        const decrypted = await window.crypto.subtle.decrypt(
            { name: "AES-GCM", iv: iv }, key, data
        );
        
        const dec = new TextDecoder();
        return dec.decode(decrypted);
    },

    // s1070 (i473): the two sync pulls (the pull and "Look at the other device's copy") use this,
    // never decrypt. It refuses, in words, a copy that isn't encrypted, has an unknown form, has a
    // salt, iv or data that is missing or the wrong length, or doesn't hold a plain object; in uid
    // mode, also one without syncFormat 2. Returns the parsed object. A refusal throws an error whose
    // syncRefusal is the words to show. Backup import keeps decrypt (old unencrypted exports import).
    // R9: the format check is only for a copy whose own epoch is a uid epoch; a copy from before the
    // cutover goes on to the pull's epoch check (the "Sync paused" words) and Look still shows it.
    SALT_BYTES: 16,
    IV_BYTES: 12,
    GCM_TAG_BYTES: 16,

    async decryptSync(jsonString, password) {
        const refuse = (what) => {
            const err = new Error('Sync copy refused: ' + what);
            err.syncRefusal = `The other device's Drive copy ${what}, so it wasn't used. Nothing was changed.`;
            return err;
        };
        let parsed;
        try { parsed = JSON.parse(jsonString); } catch (e) { throw refuse("isn't readable"); }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.isEncrypted !== true) throw refuse("isn't encrypted");
        if (parsed.encoding !== undefined && parsed.encoding !== 'base64') {
            const err = new Error('Unknown encrypted form: ' + parsed.encoding);
            err.newerFormat = true;
            err.syncRefusal = secureStorage.NEWER_FORMAT_MESSAGE;
            throw err;
        }
        const bytesOf = (name) => {
            const v = parsed[name];
            if (parsed.encoding === 'base64') {
                if (typeof v !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(v)) return null;
                try { return secureStorage._fromBase64(v); } catch (e) { return null; }
            }
            return Array.isArray(v) ? v : null;
        };
        const parts = [['salt', this.SALT_BYTES, true], ['iv', this.IV_BYTES, true], ['data', this.GCM_TAG_BYTES, false]];
        for (const [name, size, exact] of parts) {
            const b = bytesOf(name);
            if (!b) throw refuse(`is damaged (its ${name} is missing)`);
            if (exact ? b.length !== size : b.length < size) throw refuse(`is damaged (its ${name} is the wrong length)`);
        }
        const text = await secureStorage.decrypt(jsonString, password);   // a wrong password throws: the callers' own words
        let data;
        try { data = JSON.parse(text); } catch (e) { throw refuse("doesn't hold ShopFlow data"); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw refuse("doesn't hold ShopFlow data");
        if (typeof identity !== 'undefined' && await identity.uidMode() && identity.isUidEpoch(syncEpochOf(data)) && data.syncFormat !== identity.FORMAT) {
            throw refuse(`isn't in this device's sync format (format ${identity.FORMAT})`);
        }
        return data;
    }
};
// ============================================
// AUTO-BACKUP SYSTEM
// Saves a snapshot at noon and 4pm each day.
// Keeps 14 snapshots (2 per day for 7 days), and at most MAX_TOTAL_CHARS of snapshot text (i297).
// ============================================
const autoBackup = {
    // B03: the beta keeps 6 (3 school days): its data is a practice copy she can copy in again, and
    // the iPad now holds two copies of her data. The size cap below applies to the beta too.
    MAX_BACKUPS: (typeof SHOPFLOW_BUILD !== 'undefined' && SHOPFLOW_BUILD.app.isBeta) ? 6 : 14,
    // i297: a second cap, on size, after the 7 Oct crash. Counted in characters of the snapshots'
    // JSON (about bytes). Measured on fake data sized like hers: a 20.8-million-character snapshot
    // is ~6.7 MB on disk in Chrome. 200 MB keeps 10 such snapshots (5 school days), and bounds what
    // the app holds in memory when it prunes, whatever her data grows to.
    MAX_TOTAL_CHARS: 200 * 1024 * 1024,

    // Beta B24: Back up now snapshots (slot 'manual') are counted apart: the newest MAX_MANUAL are kept,
    // and they neither count toward nor are removed by the automatic caps below.
    MAX_MANUAL: 2,
    async pruneManual() {
        const manual = (await backupDb.backups.orderBy('createdAt').toArray()).filter(b => b.slot === 'manual');
        for (const b of manual.slice(0, Math.max(0, manual.length - this.MAX_MANUAL))) await backupDb.backups.delete(b.id);
    },

    // Oldest first, until both caps hold. The snapshot just made (keepId) and the newest are never removed.
    // Beta B24: Back up now's 'manual' rows are left out (pruneManual keeps them to MAX_MANUAL).
    async prune(keepId) {
        const all = (await backupDb.backups.orderBy('createdAt').toArray()).filter(b => b.slot !== 'manual');
        const sizeOf = b => (typeof b.size === 'number' ? b.size : (typeof b.data === 'string' ? b.data.length : 0));
        const newestId = all.length ? all[all.length - 1].id : null;
        let count = all.length;
        let total = all.reduce((n, b) => n + sizeOf(b), 0);
        for (const b of all) {
            if (count <= this.MAX_BACKUPS && total <= this.MAX_TOTAL_CHARS) break;
            if (b.id === keepId || b.id === newestId) continue;
            await backupDb.backups.delete(b.id);
            count--;
            total -= sizeOf(b);
        }
    },

    async save(slot) {
        try {
            const data = {};
            for (const table of db.tables) {
                data[table.name] = await table.toArray();
            }
            data.exportDate = new Date().toISOString();
            data.schemaVersion = db.verno;

            // Beta B24 (J2's Back up now): a snapshot made by hand is labelled with its own time
            const slotTime = slot === 'noon' ? '12:00 PM' : slot === 'manual'
                ? `${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} (Back up now)` : '4:00 PM';
            const label = `${new Date().toLocaleDateString('en-US', { 
                weekday: 'short', month: 'short', day: 'numeric' 
            })} — ${slotTime}`;

            const json = JSON.stringify(data);
            const id = await backupDb.backups.add({
                createdAt: new Date().toISOString(),
                localDate: getTodayString(),
                label: label,
                slot: slot,
                size: json.length,
                data: json
            });
            // Beta B24: a Back up now snapshot never prunes the noon or 4 PM ones; it keeps the newest MAX_MANUAL of its own
            if (slot === 'manual') await this.pruneManual(); else await this.prune(id);

            console.log(`✓ Auto-backup saved: ${label}`);
            appStorage.local.removeItem('auto-backup-last-failure');
            this.refreshFailureLine();   // i419: the next success clears the dashboard line
            return true;
        } catch (err) {
            console.error('Auto-backup failed:', err);
            // 3-18: say so, instead of failing silently
            const msg = this.recordFailure(err);
            if (typeof ui !== 'undefined') ui.showToast(`The ${slot === 'noon' ? '12:00' : slot === 'manual' ? 'Back up now' : '4:00'} Auto-Backup failed: ${msg}. Export a backup by hand today (Settings → Data → Export JSON).`, 'warning', 10000);
            return false;
        }
    },

    // i419 (b102): the failure is kept in this device's localStorage and shown on the dashboard,
    // because at start-up the PIN screen can cover the toast. Returns the message.
    recordFailure(err) {
        const msg = err && err.message ? err.message : String(err);
        try { appStorage.local.setItem('auto-backup-last-failure', `${new Date().toISOString()} ${msg}`.slice(0, 300)); } catch (e) { /* storage full: the toast still shows */ }
        this.refreshFailureLine();
        return msg;
    },

    // i419 (b102): "Last automatic backup failed: <date>" on the dashboard, from the stored failure.
    refreshFailureLine() {
        try {
            if (typeof pages !== 'undefined' && pages.dashboard && pages.dashboard.renderBackupFailure) pages.dashboard.renderBackupFailure();
        } catch (e) { console.error('Backup failure line:', e); }
    },

    // i419 (b101): the backup check for start-up and the one-minute timer. It never throws, so
    // nothing after it is skipped; an error before save() (reading the stored snapshots) is
    // stored and shown like a failed save.
    async checkSafely() {
        try {
            await this.runIfDue();
        } catch (err) {
            console.error('Auto-backup check failed:', err);
            this.recordFailure(err);
        }
    },

    // A labelled snapshot taken just before a risky change (plan row 1-01). Returns the new backup's id, or null.
    async saveSafety(what) {
        try {
            const data = {};
            for (const table of db.tables) {
                data[table.name] = await table.toArray();
            }
            data.exportDate = new Date().toISOString();
            data.schemaVersion = db.verno;
            const label = `${what} — ${new Date().toLocaleString('en-US', {
                weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
            })}`;
            const json = JSON.stringify(data);
            const id = await backupDb.backups.add({
                createdAt: new Date().toISOString(),
                localDate: getTodayString(),
                label: label,
                slot: 'safety',
                size: json.length,
                data: json
            });
            await this.prune(id);
            return id;
        } catch (err) {
            console.error('Safety snapshot failed:', err);
            return null;
        }
    },

    async alreadyRanToday(slot) {
        const today = getTodayString();
        const all = await backupDb.backups.toArray();
        // Compare local dates: createdAt is UTC, so after 8 PM Eastern it reads as tomorrow
        return all.some(b => b.slot === slot &&
            (b.localDate || formatDateString(new Date(b.createdAt))) === today);
    },

    async runIfDue() {
        const now = new Date();
        const hour = now.getHours();

        if (hour >= 12 && !(await this.alreadyRanToday('noon'))) {
            await this.save('noon');
        }

        if (hour >= 16 && !(await this.alreadyRanToday('4pm'))) {
            await this.save('4pm');
        }
    },

    // ── s620 (i233): Permanently Delete reaches the stored snapshots too (Mitch Q3: everywhere,
    // including the 7-day backups, within 7 days). After a Permanently Delete on either device, each
    // snapshot on that device is rewritten without the rows on the list with perm: true, and with
    // any permanently deleted student reduced to the same name-free tombstone. It runs in the
    // background a few seconds later, one snapshot at a time; a flag in localStorage makes it run
    // again at the next start if the app closed first.
    SCRUB_KEY: 'backup-scrub-due',
    _scrubTimer: null,

    scrubSoon: function() {
        try { appStorage.local.setItem(this.SCRUB_KEY, new Date().toISOString()); } catch (e) { /* the run below still goes */ }
        clearTimeout(this._scrubTimer);
        this._scrubTimer = setTimeout(() => this.scrubDeleted().catch(e => console.error('Backup scrub failed:', e)), 5000);
    },

    scrubDeleted: async function() {
        const settings = await db.settings.toArray();
        const perm = deletionLog.activeSets(settings.filter(r => deletionLog.isKey(r.key) && r.value && r.value.perm));
        const goneStudents = new Set((await db.students.toArray()).filter(s => s.permanentlyDeleted && s.permanentlyDeletedAt && s.uid).map(s => s.uid));
        let rewritten = 0;
        if (perm.size || goneStudents.size) {
            const ids = (await backupDb.backups.toArray()).map(b => b.id);   // ids only: one snapshot in memory at a time
            for (const id of ids) {
                const b = await backupDb.backups.get(id);
                if (!b || typeof b.data !== 'string') continue;
                let data;
                try { data = JSON.parse(b.data); } catch (e) { continue; }
                let changed = false;
                for (const [table, uids] of perm) {
                    if (!Array.isArray(data[table])) continue;
                    const kept = data[table].filter(r => !(r && uids.has(r.uid)));
                    if (kept.length !== data[table].length) { data[table] = kept; changed = true; }
                }
                if (Array.isArray(data.students)) {
                    // R5 fix 2b: the student's id in this snapshot (by uid); every row in it that points at
                    // that id (the identity registry), and the snapshot's activity-log lines about them
                    const ids = new Set(data.students.filter(s => s && goneStudents.has(s.uid)).map(s => String(s.id)));
                    data.students = data.students.map(s => {
                        if (!s || !goneStudents.has(s.uid)) return s;
                        const t = deletionLog.studentTombstone(s);
                        if (JSON.stringify(t) !== JSON.stringify(s)) changed = true;
                        return t;
                    });
                    if (ids.size) {
                        const hit = v => v !== null && v !== undefined && ids.has(String(v));
                        for (const [t, fields] of Object.entries(identity.REFS)) {
                            if (t === 'students' || !Array.isArray(data[t])) continue;
                            const fs = Object.keys(fields).filter(f => fields[f] === 'students');
                            if (!fs.length) continue;
                            const kept = data[t].filter(r => !(r && fs.some(f => hit(r[f]))));
                            if (kept.length !== data[t].length) { data[t] = kept; changed = true; }
                        }
                        for (const [t, spec] of Object.entries(identity.TYPED)) {
                            if (!Array.isArray(data[t])) continue;
                            const types = Object.keys(spec.types).filter(k => spec.types[k] === 'students');
                            const kept = data[t].filter(r => !(r && types.includes(r[spec.typeField]) && hit(r[spec.idField])));
                            if (kept.length !== data[t].length) { data[t] = kept; changed = true; }
                        }
                        if (Array.isArray(data.activityLog)) {
                            const kept = data.activityLog.filter(r => !deletionLog.isStudentLog(r, ids));
                            if (kept.length !== data.activityLog.length) { data.activityLog = kept; changed = true; }
                        }
                    }
                }
                // Alerts are derived (rebuilt on every dashboard visit) and their titles carry names:
                // a snapshot doesn't need them
                if (goneStudents.size && Array.isArray(data.alerts) && data.alerts.length) { data.alerts = []; changed = true; }
                if (!changed) continue;
                const json = JSON.stringify(data);
                await backupDb.backups.update(id, { data: json, size: json.length });
                rewritten++;
            }
        }
        appStorage.local.removeItem(this.SCRUB_KEY);
        return rewritten;
    },

    // s620 R5 fix 8, D-046 (her answer pending; built as B, META's recommendation): a restore brings
    // back what the snapshot has on both devices (deletions revoked) and deletes nothing on the other
    // device: work made later there stays and returns here at the next sync, as before s620.
    // true = answer A: rows made after the snapshot go on the deletion list, so both devices reset.
    RESTORE_LISTS_LATER: false,

    // 3-18: tables whose deletions the whole app already honours (deletedAt; Settings → Deleted Items)
    TOMBSTONE_TABLES: ['students', 'teams', 'activities', 'inventory'],

    // 3-18: brings an older snapshot up to today's schema (the upgrades in db.js)
    migrateSnapshot: function(data) {
        const out = { ...data };
        if (Array.isArray(out.students)) {
            out.students = out.students.map(s => {   // v11: name → firstName + lastName
                if (!s || s.firstName || s.lastName || !s.name) return s;
                const parts = String(s.name).trim().split(/\s+/);
                return { ...s, firstName: parts.shift() || '', lastName: parts.join(' ') };
            });
        }
        if (Array.isArray(out.skillLevels)) {   // v15: Novice → Beginning
            out.skillLevels = out.skillLevels.map(l => (l && l.level === 'Novice' ? { ...l, level: 'Beginning' } : l));
        }
        return out;
    },

    // 3-18: puts a snapshot back so that it survives the next sync on both devices.
    //  - Sync pauses while it runs (no upload, no download).
    //  - Only the tables in the snapshot are replaced; a table it doesn't have is left alone.
    //  - Every restored record gets updatedAt = now, so it wins newer-wins on both devices
    //    (except the two device-only settings, which keep their own values).
    //  - A student, group, assignment or inventory item made after the snapshot is kept as
    //    deleted (deletedAt = now), so the other device deletes its copy too. They show in
    //    Settings → Deleted Items and can be restored from there.
    //  - Then it uploads at once. Returns a summary.
    restoreData: async function(backup) {
        const data = this.migrateSnapshot(JSON.parse(backup.data));
        driveSync._restoring = true;
        clearTimeout(driveSync._timer);
        const now = new Date().toISOString();
        const summary = { tables: 0, records: 0, keptAsDeleted: 0, removedElsewhere: 0, uploaded: false };
        // s620: every other table too. A row made after the snapshot goes on the deletion list, so the
        // other device deletes it as well; a row the list says was deleted and that the snapshot
        // brings back gets its deletion revoked, so the other device keeps it (and gets it back).
        const laterGone = [];
        const restoredUids = new Map();
        let oldDeletions = [];
        try {
            // Wait for an upload or download already running to finish
            const waitStart = Date.now();
            while ((driveSync._pushing || driveSyncPull._busy) && Date.now() - waitStart < SYNC_TIMEOUT_MS + 5000) {
                await new Promise(r => setTimeout(r, 200));
            }
            await db.transaction('rw', db.tables, async () => {
                syncHooks.markBulk();   // the stamps below are set on purpose
                oldDeletions = (await db.settings.toArray()).filter(r => deletionLog.isKey(r.key) && deletionLog.isActive(r));
                for (const table of db.tables) {
                    const rows = data[table.name];
                    if (!Array.isArray(rows) || table.name === 'activityLog') continue;
                    const pk = table.schema.primKey.keyPath;
                    const before = await table.toArray();
                    const inSnapshot = new Set(rows.map(r => String(r[pk])));
                    if (deletionLog.tracked(table.name) && !this.TOMBSTONE_TABLES.includes(table.name)) {
                        const snapUids = new Set(rows.map(r => r && r.uid).filter(Boolean));
                        restoredUids.set(table.name, snapUids);
                        // R5 fix 7: never a row the snapshot has, by uid or by primary key (IndexedDB never reuses an id)
                        if (this.RESTORE_LISTS_LATER) {
                            for (const r of before) if (r.uid && !snapUids.has(r.uid) && !inSnapshot.has(String(r[pk]))) laterGone.push({ table: table.name, uid: r.uid });
                        }
                    } else if (deletionLog.tracked(table.name)) {
                        restoredUids.set(table.name, new Set(rows.map(r => r && r.uid).filter(Boolean)));
                    }
                    await table.clear();
                    // s620 (R5 v2): deletion-list rows keep their own stamps, so an older snapshot's entry
                    // never beats a later revoke on the other device (D-046 B: delete nothing there)
                    const stamped = rows.map(r => (syncHooks.deviceOnly(table.name, r) || (table.name === 'settings' && r && deletionLog.isKey(r.key)) ? r : { ...r, updatedAt: now }));
                    if (stamped.length) await table.bulkAdd(stamped);
                    if (this.TOMBSTONE_TABLES.includes(table.name)) {
                        const later = before.filter(r => !inSnapshot.has(String(r[pk])) && !r.deletedAt);
                        for (const r of later) await table.put({ ...r, deletedAt: now, updatedAt: now, ...(table.name === 'students' ? { status: 'deleted' } : {}) });
                        summary.keptAsDeleted += later.length;
                    }
                    summary.tables++;
                    summary.records += stamped.length;
                }
                // s620 (R5 fix 6: in the same transaction, so a close can't separate them from the restore).
                // The list entries carry their own updatedAt; the upload below sends them.
                const snapDeletions = (Array.isArray(data.settings) ? data.settings : []).filter(r => r && deletionLog.isKey(r.key) && deletionLog.isActive(r));
                const back = [...oldDeletions, ...snapDeletions].filter(r => restoredUids.has(r.value.table) && restoredUids.get(r.value.table).has(r.value.uid))
                    .map(r => ({ table: r.value.table, uid: r.value.uid, after: r.updatedAt }));
                if (back.length) summary.revoked = await deletionLog.revoke(back);
                if (laterGone.length) summary.removedElsewhere = await deletionLog.flush(laterGone);
            });
        } finally {
            driveSync._restoring = false;
        }
        // Upload at once, so the other device gets the restored data at its next sync
        // (part of the Restore she pressed, so it runs even with automations off: 1-16)
        driveSync._dirty = true;
        summary.uploaded = await driveSync.push({ manual: true });
        return summary;
    },

    async restore(backupId) {
        try {
            const backup = await backupDb.backups.get(backupId);
            if (!backup || !backup.data) {
                ui.showToast('Backup not found.', 'error');
                return;
            }

            // P20 (§9 finding 6, §10.4): after the identity cutover, a snapshot from another epoch
            // can't be restored. Checked before the safety snapshot, so a refusal uses no slot.
            const localEpoch = await localSyncEpoch();
            const snapEpoch = syncEpochOf(JSON.parse(backup.data));
            if ((identity.isUidEpoch(localEpoch) || identity.isUidEpoch(snapEpoch)) && snapEpoch !== localEpoch) {
                ui.showToast(`This snapshot is from ${epochSide(snapEpoch)} and this device is from ${epochSide(localEpoch)}. It can't be restored. Nothing was changed.`, 'error', 10000);
                return;
            }

            // A safety snapshot of the current data first, so the restore can be undone
            const safetyId = await this.saveSafety('Before restore');
            if (!safetyId) {
                ui.showToast('Could not save a safety snapshot first, so nothing was restored.', 'error');
                return;
            }

            const s = await this.restoreData(backup);
            const syncOn = appStorage.local.getItem('drive-sync-enabled') === 'true';
            ui.showToast(`Restored to: ${backup.label} (${s.records} records${s.keptAsDeleted ? `; ${s.keptAsDeleted} made later kept as deleted` : ''})${syncOn ? (sendWords.off() ? ' · upload stopped: sending is off' : s.uploaded ? ' · uploaded' : ' · upload failed: press Sync Now') : ''}. Reloading...`, 'success', 4000);
            setTimeout(() => window.location.reload(), 1500);
        } catch (err) {
            console.error('Restore failed:', err);
            ui.showToast('Restore failed — backup may be corrupted.', 'error');
        }
    },

    async renderList(containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const all = await backupDb.backups.orderBy('createdAt').reverse().toArray();

        if (all.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No auto-backups yet. Open the app at noon or after 4pm to generate one.</p>';
            return;
        }

        container.innerHTML = '';
        // Beta B24: one listener on the list, no inline handlers
        if (!container.dataset.wired) {
            container.dataset.wired = '1';
            container.addEventListener('click', e => { const b = e.target.closest('button[data-backup-restore]'); if (b) this.confirmRestore(Number(b.dataset.backupRestore)); });
        }
        all.forEach(backup => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <div>
                    <span style="font-weight: 500;">${escapeHtml(backup.label)}</span>
                </div>
                <button type="button" class="btn btn--secondary" data-backup-restore="${backup.id}" aria-label="Restore the backup of ${escapeHtml(backup.label)}">Restore</button>
            `;
            container.appendChild(row);
        });
    },

    async confirmRestore(backupId) {
        const backup = await backupDb.backups.get(backupId);
        if (!backup) {
            ui.showToast('Backup not found.', 'error');
            return;
        }

        const confirmed = confirm(
            `Restore to: "${backup.label}"?\n\n` +
            `This will REPLACE all current data with that snapshot.\n` +
            `Any changes made after that snapshot will be lost.\n\n` +
            `Your current data will be saved as a safety snapshot first, ` +
            `so you can undo this if needed.\n\n` +
            `Click OK to proceed.`
        );

        if (confirmed) {
            this.restore(backupId);
        }
    }
};

// =============================================
// GOOGLE DRIVE AUTO-SYNC (Sprint 8)
// Pushes encrypted backup to Drive after data changes.
// Pulls from other device on app load — silently, no page refresh.
// =============================================

// A sync request that gives up after SYNC_TIMEOUT_MS instead of hanging, so Sync Now
// always reaches its result message (plan row 1-14, i077).
const SYNC_TIMEOUT_MS = 120000;
async function syncFetch(url, options) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS) : null;
    try {
        // 2-04: retries once when the reply is lost; a lost reply comes back as status 'error'
        return await webhookFetch(url, controller ? { ...options, signal: controller.signal } : options);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

const driveSync = {
    _dirty: false,
    _timer: null,
    _pushing: false,
    _pendingMerge: null, // Holds pulled data if a form is open
    _pendingMergeTs: null, // The other device's timestamp for that pending data
    _changeSeq: 0,       // Counts markDirty calls, so an edit made during an upload isn't lost (plan row 1-14)
    _retryMs: 0,         // Current wait before retrying a failed upload (grows, capped)
    DEBOUNCE_MS: 30000,  // 30 seconds after last change
    RETRY_MIN_MS: 60000,
    RETRY_MAX_MS: 15 * 60000,

    // 1-16 (s390): automatic sync (the on-load pull, the upload after a change, its retries and the
    // back-online upload) runs only while Email Automations are on. Turning automations off stops it;
    // what she presses herself (Sync Now, Check for Updates, the upload a Restore makes) passes { manual: true }.
    autoSyncAllowed: function() {
        return appStorage.local.getItem('automations-enabled') === 'true';
    },

    markDirty: function() {
        if (appStorage.local.getItem('drive-sync-enabled') !== 'true') return;
        this._dirty = true;
        this._changeSeq++;
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.push(), this.DEBOUNCE_MS);
    },

    // The file an upload sends: every table, schemaVersion, exportDate and the webhook addresses.
    // Upload only (P16 N4) sends exactly the same file.
    buildSyncFile: async function() {
        // P20: in uid mode, rows still without a uid (an old tab's) get one first (§9 finding 2b)
        const uidMode = await identity.uidMode();
        if (uidMode) await identity.fillMissingUids();
        const data = {};
        for (const table of db.tables) {
            data[table.name] = await table.toArray();
        }
        data.schemaVersion = db.verno;
        data.appVersion = '1.0';
        data.exportDate = new Date().toISOString();
        data.exportDevice = navigator.userAgent;

        data.webhooks = {};
        ['wildcat', 'absent'].forEach(type => {
            const url = appStorage.local.getItem(`webhook_${type}`);
            if (url) data.webhooks[type] = url;
        });
        if (uidMode) identity.markSyncFile(data, await identity.spaceToken());   // P20: syncFormat 2, the epoch marker, no activityLog or alerts
        return data;
    },

    // P16 N6: the message when the other device's copy is from the other side of a sync epoch
    epochRefusalMessage: function(localEpoch, remoteEpoch) {
        const other = syncThisDevice() === 'iPad' ? 'PC' : 'iPad';
        // P20: the identity cutover is named as such
        this._lastRefusedEvent = (identity.isUidEpoch(localEpoch) || identity.isUidEpoch(remoteEpoch)) ? 'the identity cutover' : 'the skills migration';
        if (identity.isUidEpoch(localEpoch) && !identity.isUidEpoch(remoteEpoch)) {
            return `Sync paused: the ${other}'s Drive copy is from before the identity cutover. Nothing was changed. On that device, use Upload only (sync off) after it has been re-seeded.`;
        }
        if (!identity.isUidEpoch(localEpoch) && identity.isUidEpoch(remoteEpoch)) {
            return `Sync paused: the ${other}'s Drive copy is from after the identity cutover, and this device is from before it. Nothing was changed. Re-seed this device from the cutover export (Import JSON → Replace All), then use Upload only (sync off).`;
        }
        if (localEpoch && !remoteEpoch) {
            return `Sync paused: the ${other}'s Drive copy is from before the skills migration. Nothing was changed. On that device, use Upload only (sync off) after it has been re-seeded.`;
        }
        if (!localEpoch && remoteEpoch) {
            return `Sync paused: the ${other}'s Drive copy is from after the skills migration, and this device is from before it. Nothing was changed. Re-seed this device from the migrated export (Import JSON → Replace All), then use Upload only (sync off).`;
        }
        return `Sync paused: the ${other}'s Drive copy (${remoteEpoch}) and this device (${localEpoch}) are from different sync events. Nothing was changed.`;
    },

    // P20 (§9 finding 4): the webhook refuses an upload older than the Drive copy's format
    // (code 'sync-format-older'). The refusal shows on the sync card, not only in the console, and
    // while this device is from before the cutover it offers "Upload only (undo the cutover)".
    noteFormatRefusal: function(result) {
        if (result && result.status === 'error' && result.code === 'sync-format-older') {
            appStorage.local.setItem('drive-sync-format-refused', `Upload refused (${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}): ${result.message || 'this device\'s ShopFlow is older than the Drive copy.'}`);
        } else if (result && result.status === 'success') {
            appStorage.local.removeItem('drive-sync-format-refused');
        }
        this.updateSyncStatusUI();
    },

    // Records (or clears) the "Sync paused" message, shown on the sync card and the Data check
    setSyncPaused: function(message) {
        if (message) appStorage.local.setItem('drive-sync-paused', message);
        else appStorage.local.removeItem('drive-sync-paused');
        this.updateSyncStatusUI();
    },

    // i177: she clears a left-over "Sync paused" line by hand. Only the message goes: the check
    // behind it runs on every download, so if the two copies still don't match, it comes back.
    clearSyncPaused: function() {
        if (!appStorage.local.getItem('drive-sync-paused')) { this.updateSyncStatusUI(); return; }
        if (!confirm('Clear the "Sync paused" message? Nothing else changes. If the two Drive copies still don\'t match, the next sync pauses again and says why.')) return;
        this.setSyncPaused(null);
        ui.showToast('"Sync paused" message cleared.', 'success');
    },

    // Returns true if this call uploaded successfully.
    push: async function(opts) {
        if (!this._dirty || this._pushing || this._restoring) return false;   // 3-18: paused during a restore
        if (!navigator.onLine) return false;
        if (!(opts && opts.manual) && !this.autoSyncAllowed()) return false;   // 1-16 (s390): automations off

        const syncEnabled = appStorage.local.getItem('drive-sync-enabled') === 'true';
        const syncPassword = appStorage.local.getItem('drive-sync-password');
        if (!syncEnabled || !syncPassword) return false;

        const webhookUrl = appStorage.local.getItem('webhook_absent') ||
                            appStorage.local.getItem('webhook_wildcat');
        const webhookToken = appStorage.local.getItem('webhook_token');
        if (!webhookUrl || !webhookToken) return false;

        this._pushing = true;
        // Changes made after this point are not in this upload, so they must stay dirty (push race, DL13)
        const seqAtStart = this._changeSeq;
        let ok = false;

        try {
            const data = await this.buildSyncFile();
            const rawJson = JSON.stringify(data);
            const encryptedJson = await secureStorage.encrypt(rawJson, syncPassword, { compact: true });
            const deviceId = syncThisDevice();

            const response = await syncFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'save_to_drive',
                    token: webhookToken,
                    encryptedData: encryptedJson,
                    deviceId: deviceId,
                    timestamp: new Date().toISOString(),
                    schemaVersion: db.verno,
                    ...(data.syncFormat ? { syncFormat: data.syncFormat } : {})   // P20: the webhook's format guard
                }),
                // Beta B02: an upload no tap asked for (a change, a timer) is stopped silently in the beta
                betaAutomatic: !(opts && opts.manual)
            });

            const result = await response.json();
            this.noteFormatRefusal(result);   // P20
            if (result.status === 'success') {
                ok = true;
                // Only clean if nothing changed while uploading; otherwise the next cycle uploads the newer data
                if (this._changeSeq === seqAtStart) this._dirty = false;
                if (!sendWords.off()) appStorage.local.setItem('last-drive-sync-push', new Date().toISOString());   // B2W (i615)
                this.updateSyncStatusUI();
                console.log('Drive sync: pushed successfully');
            } else {
                console.error('Drive sync push returned error:', result.message);
            }
        } catch (err) {
            console.error('Drive sync push failed:', err);
        } finally {
            this._pushing = false;
            // Anything still unsent gets another try: the normal delay after a success,
            // a growing delay (1 min, doubling, at most 15 min) after a failure.
            if (ok) this._retryMs = 0;
            else this._retryMs = Math.min(this.RETRY_MAX_MS, Math.max(this.RETRY_MIN_MS, this._retryMs * 2));
            if (this._dirty) {
                clearTimeout(this._timer);
                this._timer = setTimeout(() => this.push(), ok ? this.DEBOUNCE_MS : this._retryMs);
            }
        }
        return ok;
    },

    /**
     * Checks if a form is currently open/dirty.
     * Returns true if it's safe to apply pulled data.
     */
    isIdle: function() {
        // Check for any open modals or forms with unsaved data
        const openModal = document.querySelector('.modal-backdrop:not(.hidden)');
        if (openModal) return false;
        // Check for any focused input/textarea (user is actively typing)
        const focused = document.activeElement;
        if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.tagName === 'SELECT')) return false;
        return true;
    },

    /**
     * Apply pulled data silently — no page refresh.
     * Uses the same merge logic as executeImport.
     */
    // remoteTimestamp: the other device's own clock time for this data (plan row 1-14, pull clock)
    // Returns 'applied', 'refused' (the copy is from the other side of a sync epoch) or 'failed'.
    // i230: Save Team deletes a removed member's teamMembers row outright, so the merge never
    // saw the removal and the other device's copy brought the member back (a team of 3 became
    // the union of both devices' lists). Save Team also writes a 'left' row to teamHistory, which
    // syncs. After a merge, a membership whose latest history event is 'left', later than the
    // membership row itself, is removed here as well. A later 'joined' (or a membership saved
    // after the 'left') keeps it. Only pairs whose team and student both exist here are touched.
    reconcileTeamMembers: async function() {
        const latest = new Map();
        for (const h of await db.teamHistory.toArray()) {
            if (h.action !== 'left' && h.action !== 'joined') continue;
            const key = String(h.teamId) + '|' + String(h.studentId);
            const prev = latest.get(key);
            if (!prev || String(h.timestamp || '') > String(prev.timestamp || '')) latest.set(key, h);
        }
        if (latest.size === 0) return 0;
        const teamIds = new Set((await db.teams.toArray()).map(t => String(t.id)));
        const studentIds = new Set((await db.students.toArray()).map(st => String(st.id)));
        let removed = 0;
        for (const m of await db.teamMembers.toArray()) {
            const h = latest.get(String(m.teamId) + '|' + String(m.studentId));
            if (!h || h.action !== 'left') continue;
            if (!teamIds.has(String(m.teamId)) || !studentIds.has(String(m.studentId))) continue;
            const since = String(m.updatedAt || m.createdAt || '');
            if (since >= String(h.timestamp || '')) continue;
            await db.teamMembers.delete(m.id);
            removed++;
        }
        return removed;
    },

    applyPulledData: async function(data, remoteTimestamp) {
        try {
            // P16 N6: never merge a copy from the other side of the skills migration. Change nothing,
            // keep the pull clock as it is, and drop any queued copy.
            const localEpoch = await localSyncEpoch();
            const remoteEpoch = syncEpochOf(data);
            if (localEpoch !== remoteEpoch) {
                this._pendingMerge = null;
                this._pendingMergeTs = null;
                const msg = this.epochRefusalMessage(localEpoch, remoteEpoch);
                this.setSyncPaused(msg);
                console.warn('Drive sync: ' + msg);
                return 'refused';
            }

            // P20: after the identity cutover the uid merge (identity.js) replaces everything below
            if (identity.isUidEpoch(localEpoch)) return await this.applyPulledDataByUid(data, remoteTimestamp);

            let added = 0, updated = 0, skipped = 0;
            let rosterJoined = false;   // i314: a joined record holds ids the other device lacks: upload it

            const naturalKeys = {
                attendance: ['studentId', 'date', 'period'],
                checkpointCompletions: ['checkpointId', 'studentId'],
                submissions: ['activityId', 'studentId'],
                skillLevels: ['studentId', 'skillId'],
                // i162: ratings match on the same key Replace All and Merge import use, not on id.
                // Both devices hand out the same ids (after the re-seed, the same next id), so by
                // id one device's new rating could overwrite the other's (FF4).
                skillObservations: ['studentId', 'skillId', 'activityId', 'createdAt'],
                certifications: ['studentId', 'toolId'],
                wildcatSchedule: ['studentId', 'targetDate'],
                teamMembers: ['teamId', 'studentId'],
                // i230: team history rows from the two devices can share an id; matched by id, one
                // device's 'left'/'joined' row overwrote the other's
                teamHistory: ['teamId', 'studentId', 'action', 'timestamp'],
                enrollments: ['studentId', 'period', 'schoolYear'],
                settings: ['key'],
                activityStandards: ['activityId', 'standardId'],
                activitySkills: ['activityId', 'skillId']
            };

            await db.transaction('rw', db.tables, async () => {
                syncHooks.markBulk();   // 3-17: the other device's records keep their own timestamps
                for (const table of db.tables) {
                    const tableName = table.name;
                    // i261: device-only tables. Alerts are rebuilt from the data on every dashboard
                    // visit with new ids, so matching them by id added the other device's set.
                    if (syncHooks.LOCAL_TABLES.includes(tableName)) continue;
                    const importRecords = data[tableName];
                    if (!importRecords || !Array.isArray(importRecords) || importRecords.length === 0) continue;

                    const primaryKey = table.schema.primKey.keyPath;
                    const natKey = naturalKeys[tableName];

                    if (natKey) {
                        const localRecords = await table.toArray();
                        const makeNatKeyStr = (rec) => natKey.map(f => String(rec[f] ?? '')).join('|');
                        const localMap = new Map();
                        localRecords.forEach(r => localMap.set(makeNatKeyStr(r), r));

                        for (const importRec of importRecords) {
                            const natKeyStr = makeNatKeyStr(importRec);
                            const localRec = localMap.get(natKeyStr);

                            if (!localRec) {
                                const recCopy = { ...importRec };
                                if (primaryKey === '++id' || table.schema.primKey.auto) {
                                    // i162: a rating keeps the other device's id when that id is free here,
                                    // so ids drift apart as little as possible (a device still on the old,
                                    // by-id code then overwrites less)
                                    const keepId = tableName === 'skillObservations' && recCopy.id != null && !(await table.get(recCopy.id));
                                    if (!keepId) delete recCopy.id;
                                }
                                await table.add(recCopy);
                                added++;
                            } else if (tableName === 'settings' && rosterNotified.isKey(natKeyStr)) {
                                // i314: the day's Notify Teachers record joins both lists, so a student
                                // emailed from either device is never emailed again that day
                                const joined = rosterNotified.merge(localRec, importRec);
                                if (joined) {
                                    await table.put(joined);
                                    updated++;
                                    rosterJoined = true;
                                } else {
                                    skipped++;
                                }
                            } else {
                                const importTime = importRec.updatedAt || importRec.createdAt || '';
                                const localTime = localRec.updatedAt || localRec.createdAt || '';
                                // I646: rubric scores join criterion by criterion (rubricMerge, utils.js);
                                // every other field stays newer-wins
                                const rub = tableName === 'submissions' ? rubricMerge.merge(localRec, importRec) : null;
                                if (importTime > localTime) {
                                    const recCopy = { ...importRec, ...(rub || {}) };
                                    recCopy[primaryKey] = localRec[primaryKey];
                                    await table.put(recCopy);
                                    if (rub) localMap.set(natKeyStr, recCopy);   // I646: a second copy in the file meets this one
                                    updated++;
                                } else if (rub && rubricMerge.differs(localRec, rub)) {
                                    // the older row from the other device still holds criteria this one lacks
                                    await table.update(localRec[primaryKey], rub);
                                    localMap.set(natKeyStr, { ...localRec, ...rub });
                                    updated++;
                                } else {
                                    skipped++;
                                }
                            }
                        }
                    } else {
                        for (const importRec of importRecords) {
                            const recKey = importRec[primaryKey];
                            if (recKey === undefined) continue;
                            const localRec = await table.get(recKey);
                            if (!localRec) {
                                // Don't resurrect permanently-deleted records
                                if (importRec.deletedAt) {
                                    skipped++;
                                } else {
                                    await table.put(importRec);
                                    added++;
                                }
                            } else {
                                // Deletion is a one-way door: if either side has deletedAt, deleted wins
                                const localDeleted = !!localRec.deletedAt;
                                const importDeleted = !!importRec.deletedAt;
                                // 3-18: except that a deliberate restore (restoredAt) newer than the deletion wins
                                if (localDeleted && !importDeleted) {
                                    if (importRec.restoredAt && importRec.restoredAt > localRec.deletedAt) {
                                        await table.put(importRec); // restored on the other device after this deletion
                                        updated++;
                                    } else {
                                        skipped++; // local is deleted, don't resurrect
                                    }
                                } else if (!localDeleted && importDeleted) {
                                    if (localRec.restoredAt && localRec.restoredAt > importRec.deletedAt) {
                                        skipped++; // restored here after the other device's deletion
                                    } else {
                                        await table.put(importRec); // propagate deletion from remote
                                        updated++;
                                    }
                                } else {
                                    // Both alive or both deleted — normal timestamp wins
                                    const importTime = importRec.updatedAt || importRec.createdAt || '';
                                    const localTime = localRec.updatedAt || localRec.createdAt || '';
                                    if (importTime > localTime) {
                                        await table.put(importRec);
                                        updated++;
                                    } else {
                                        skipped++;
                                    }
                                }
                            }
                        }
                    }
                }
            });

            // Post-merge deduplication
            try {
                const dedupeNaturalKeys = {
                    attendance: ['studentId', 'date', 'period'],
                    checkpointCompletions: ['checkpointId', 'studentId'],
                    submissions: ['activityId', 'studentId'],
                    skillLevels: ['studentId', 'skillId'],
                    skillObservations: ['studentId', 'skillId', 'activityId', 'createdAt'],   // i162
                    certifications: ['studentId', 'toolId'],
                    wildcatSchedule: ['studentId', 'targetDate'],
                    teamMembers: ['teamId', 'studentId'],
                    teamHistory: ['teamId', 'studentId', 'action', 'timestamp'],   // i230
                    enrollments: ['studentId', 'period', 'schoolYear'],
                    settings: ['key'],
                    activityStandards: ['activityId', 'standardId'],
                    activitySkills: ['activityId', 'skillId']
                };

                let totalDeduped = 0;
                for (const [tableName, keyFields] of Object.entries(dedupeNaturalKeys)) {
                    const table = db.table(tableName);
                    if (!table) continue;
                    const allRecords = await table.toArray();
                    if (allRecords.length === 0) continue;
                    const groups = new Map();
                    for (const rec of allRecords) {
                        const key = keyFields.map(f => String(rec[f] ?? '')).join('|');
                        if (!groups.has(key)) groups.set(key, [rec]);
                        else groups.get(key).push(rec);
                    }
                    for (const [, records] of groups) {
                        if (records.length <= 1) continue;
                        records.sort((a, b) => {
                            const timeA = a.updatedAt || a.createdAt || '';
                            const timeB = b.updatedAt || b.createdAt || '';
                            return timeB.localeCompare(timeA);
                        });
                        // I646: the kept row (the newest, as before) first takes every dropped copy's
                        // rubric scores, criterion by criterion; its own time stays as it is
                        const rub = tableName === 'submissions' ? rubricMerge.mergeAll(records) : null;
                        if (rub && rubricMerge.differs(records[0], rub)) {
                            await db.transaction('rw', table, async () => {
                                syncHooks.markBulk();
                                await table.update(records[0].id, rub);
                            });
                        }
                        for (let i = 1; i < records.length; i++) {
                            await table.delete(records[i].id);
                            totalDeduped++;
                        }
                    }
                }
                if (totalDeduped > 0) {
                    console.log(`Drive sync: removed ${totalDeduped} duplicate record(s)`);
                }
            } catch (e) {
                console.error('Drive sync: deduplication error', e);
            }

            // i230: a removal from a team syncs (see reconcileTeamMembers)
            try {
                const removedPairs = await this.reconcileTeamMembers();
                if (removedPairs > 0) console.log(`Drive sync: ${removedPairs} team removal(s) applied`);
            } catch (e) {
                console.error('Drive sync: team removals error', e);
            }

            // Task-specific deduplication by autoKey
            // Auto-tasks can be independently generated on both devices with different IDs.
            // When synced, both copies exist. Dedupe by autoKey, keeping the newest (which
            // may be the completed version).
            try {
                const allTasks = await db.tasks.toArray();
                const autoKeyGroups = new Map();
                for (const task of allTasks) {
                    if (!task.autoKey) continue;
                    if (!autoKeyGroups.has(task.autoKey)) autoKeyGroups.set(task.autoKey, []);
                    autoKeyGroups.get(task.autoKey).push(task);
                }
                let taskDeduped = 0;
                for (const [, tasks] of autoKeyGroups) {
                    if (tasks.length <= 1) continue;
                    // Newest updatedAt wins — whether completed or pending
                    tasks.sort((a, b) => {
                        const timeA = a.updatedAt || a.createdAt || '';
                        const timeB = b.updatedAt || b.createdAt || '';
                        return timeB.localeCompare(timeA);
                    });
                    // Keep the first (winner), delete the rest
                    for (let i = 1; i < tasks.length; i++) {
                        await db.tasks.delete(tasks[i].id);
                        taskDeduped++;
                    }
                }
                if (taskDeduped > 0) {
                    console.log(`Drive sync: removed ${taskDeduped} duplicate auto-task(s) by autoKey`);
                }
            } catch (e) {
                console.error('Drive sync: task deduplication error', e);
            }

            appStorage.local.setItem('last-drive-sync-received', new Date().toISOString());
            if (rosterJoined) this.markDirty();
            if (remoteTimestamp) appStorage.local.setItem('last-drive-sync-remote-ts', remoteTimestamp);
            this._pendingMerge = null;
            this._pendingMergeTs = null;
            appStorage.local.removeItem('drive-sync-paused');
            this.updateSyncStatusUI();
            console.log(`Drive sync: applied pulled data — ${added} added, ${updated} updated, ${skipped} unchanged`);
            return 'applied';

        } catch (err) {
            console.error('Drive sync: failed to apply pulled data', err);
            return 'failed';
        }
    },

    // P20: the pull in uid mode. The same bookkeeping as applyPulledData's; the merge is identity.merge.
    applyPulledDataByUid: async function(data, remoteTimestamp) {
        const s = await identity.merge(data, { mode: 'pull' });
        appStorage.local.setItem('last-drive-sync-received', new Date().toISOString());
        if (remoteTimestamp) appStorage.local.setItem('last-drive-sync-remote-ts', remoteTimestamp);
        this._pendingMerge = null;
        this._pendingMergeTs = null;
        appStorage.local.removeItem('drive-sync-paused');
        this._lastUnresolved = s.unresolved;
        this._lastSkippedNoUid = s.skippedNoUid;
        this.updateSyncStatusUI();
        console.log(`Drive sync (uid): ${s.added} added, ${s.updated} updated, ${s.skipped} unchanged, ${s.settings} settings, ${s.deduped} duplicates removed, ${s.unresolved} unresolved, ${s.skippedNoUid} skipped (no uid)`);
        this._lastApplyChanged = s.added + s.updated + s.settings + s.deduped;
        return 'applied';
    },

    /**
     * Called when user navigates between pages.
     * If there's a pending merge and we're now idle, apply it.
     */
    applyPendingIfIdle: function() {
        if (this._pendingMerge && this.isIdle()) {
            console.log('Drive sync: applying pending merge now that app is idle');
            this.applyPulledData(this._pendingMerge, this._pendingMergeTs);
        }
    },

    updateSyncStatusUI: function() {
        const lastPushEl = document.getElementById('drive-sync-last-push');
        const lastPullEl = document.getElementById('drive-sync-last-pull');
        if (lastPushEl) {
            const lastPush = appStorage.local.getItem('last-drive-sync-push');
            // B2W (i615): with sending off nothing is ever pushed, so no time shows (not even one a stopped push left)
            lastPushEl.textContent = sendWords.off() ? 'none (sending is off)' : (lastPush ? formatTimeAgo(new Date(lastPush)) : 'Never');
        }
        if (lastPullEl) {
            const lastPull = appStorage.local.getItem('last-drive-sync-received');
            lastPullEl.textContent = lastPull ? formatTimeAgo(new Date(lastPull)) : 'Never';
        }
        // The last Sync Now result stays on screen, so it can't be missed (plan row 1-14, i077)
        const resultEl = document.getElementById('drive-sync-now-result');
        if (resultEl) resultEl.textContent = appStorage.local.getItem('last-sync-now-result') || '';
        // 1-16 (s390): sync is on but automations are off, so only Sync Now syncs
        const autoOffEl = document.getElementById('drive-sync-auto-off');
        if (autoOffEl) {
            const autoOff = appStorage.local.getItem('drive-sync-enabled') === 'true' && !this.autoSyncAllowed();
            autoOffEl.textContent = autoOff ? 'Automatic sync is off because Email Automations are off. Sync Now still works.' : '';
            autoOffEl.style.display = autoOff ? '' : 'none';
        }
        // P16 N6: "Sync paused" stays on screen until a copy is applied again
        const pausedEl = document.getElementById('drive-sync-paused');
        if (pausedEl) {
            const paused = appStorage.local.getItem('drive-sync-paused') || '';
            pausedEl.textContent = paused ? '✗ ' + paused : '';
            pausedEl.style.display = paused ? '' : 'none';
        }
        const pausedClear = document.getElementById('drive-sync-paused-clear');
        if (pausedClear) pausedClear.style.display = appStorage.local.getItem('drive-sync-paused') ? '' : 'none';
        // P16 N4: Upload only is offered only while sync is off
        const uploadOnlyBtn = document.getElementById('drive-upload-only-btn');
        if (uploadOnlyBtn) uploadOnlyBtn.style.display = appStorage.local.getItem('drive-sync-enabled') === 'true' ? 'none' : '';
        const uploadOnlyEl = document.getElementById('drive-upload-only-result');
        if (uploadOnlyEl) uploadOnlyEl.textContent = appStorage.local.getItem('last-upload-only-result') || '';
        // P20: a refused upload shows here; the undo button only with sync off and a refusal on record
        const refused = appStorage.local.getItem('drive-sync-format-refused') || '';
        const refusedEl = document.getElementById('drive-sync-format-refused');
        if (refusedEl) { refusedEl.textContent = refused ? '✗ ' + refused : ''; refusedEl.style.display = refused ? '' : 'none'; }
        const undoBtn = document.getElementById('drive-upload-undo-btn');
        if (undoBtn) {
            undoBtn.style.display = 'none';
            if (refused && appStorage.local.getItem('drive-sync-enabled') !== 'true') {
                identity.uidMode().then(u => { if (!u && appStorage.local.getItem('drive-sync-format-refused')) undoBtn.style.display = ''; }).catch(() => {});
            }
        }
    }
};

// ── Every local change is stamped and queued for upload (plan row 3-17, DL14 X20 X28, O7) ──
// Dexie hooks on every synced table:
//  - a new record without updatedAt gets one (and createdAt, except settings);
//  - an update that doesn't set updatedAt gets it set now (a put() that leaves it out counts);
//  - any create, update or delete marks the data dirty, so it uploads 30 s later.
// Before this, a settings row written without updatedAt (the period map, school year, calendar,
// skill categories…) and many class and note edits never reached the other device: the merge is
// newer-wins on updatedAt. Writes that carry data from elsewhere keep their own timestamps: the
// pull's merge, the backup imports and a backup restore mark their transaction with markBulk().
// Two settings belong to one device and are never stamped: the time of this device's last export
// (the skills migration checks it) and the anonymous-id counter (newer-wins could step it back).
const syncHooks = {
    // Device-only tables: never stamped, never mark the data dirty, skipped on pull. Alerts (i261)
    // are derived: alertsEngine.refresh() clears and re-adds them on every dashboard visit, which
    // would otherwise start an upload each time.
    LOCAL_TABLES: ['activityLog', 'alerts'],
    DEVICE_SETTINGS: ['last-manual-export', 'anon-id-counter', 'identity-space'],   // identity-space: P20, this database's id-space token
    _installed: false,

    markBulk: function() {
        if (typeof Dexie !== 'undefined' && Dexie.currentTransaction) Dexie.currentTransaction.__syncBulk = true;
    },

    isBulk: function(trans) { return !!(trans && trans.__syncBulk); },

    deviceOnly: function(tableName, obj) {
        return tableName === 'settings' && !!obj && this.DEVICE_SETTINGS.includes(obj.key);
    },

    install: function() {
        if (this._installed) return;
        this._installed = true;
        const self = this;
        for (const table of db.tables) {
            const name = table.name;
            if (self.LOCAL_TABLES.includes(name)) continue;
            table.hook('creating', function(primKey, obj, trans) {
                if (self.isBulk(trans)) return;
                if (!self.deviceOnly(name, obj)) {
                    const now = new Date().toISOString();
                    if (!obj.updatedAt) obj.updatedAt = now;
                    if (name !== 'settings' && !obj.createdAt) obj.createdAt = now;
                }
                // P20: every row made on this device gets a uid (rows arriving by sync or import keep their own)
                if (!obj.uid && typeof identity !== 'undefined' && identity.carriesUid(name)) obj.uid = identity.newUid();
                driveSync.markDirty();
            });
            table.hook('updating', function(mods, primKey, obj, trans) {
                if (self.isBulk(trans)) return undefined;
                driveSync.markDirty();
                if (self.deviceOnly(name, obj)) return undefined;
                if (Object.prototype.hasOwnProperty.call(mods, 'updatedAt') && mods.updatedAt) return undefined;
                return { updatedAt: new Date().toISOString() };
            });
            table.hook('deleting', function(primKey, obj, trans) {
                if (self.isBulk(trans)) return;
                driveSync.markDirty();
                deletionLog.capture(name, obj, trans);   // s620: the other device deletes it too
            });
        }
    }
};

// ── s620 (i233): deletions reach the other device ──
// A hard delete used to reach the other device only for the four tables with soft deletes: any
// other row deleted here came back at the next sync, because the other device still had it and the
// uid merge adds what it lacks. Now every hard delete made on this device (not a pull, an import or
// a restore: those are marked bulk) is written to a synced list of deletions, keyed on the uids:
// one settings row per deleted row, key 'deleted-uid-<table>:<uid>', value { table, uid, at }
// (plus perm: true for Permanently Delete, and revokedAt when a restore brings the row back).
// No names, no other fields. Settings already sync by key, newer wins, so the list needs no new
// table and no Dexie change. The uid merge (identity.merge) skips every row on the list and
// deletes this device's copy, with its children (CASCADE).
// The deleting hook can't write to settings inside the delete's own transaction, so the uids wait
// in localStorage (which survives a close) and are written when the transaction completes; one
// left over (a close at that moment) is written at the next start if the row is really gone.
const deletionLog = {
    PREFIX: 'deleted-uid-',
    PENDING_KEY: 'deletion-log-pending',
    KEEP_DAYS: 180,   // a device that hasn't synced for this long could bring a row back
    // Rows that go with their parent, on this device and on the one that receives the deletion
    // (R5 fix 1: a skill's levels are not here. On the deleting device a skill with levels can't be
    // deleted, so they could only ever be the receiving device's student levels: GUARDS keeps those.)
    CASCADE: {
        skills: [['activitySkills', 'skillId']],
        standards: [['activityStandards', 'standardId']],
        teams: [['teamMembers', 'teamId']],
        checkpoints: [['checkpointCompletions', 'checkpointId']],
        activities: [['checkpoints', 'activityId'], ['activitySkills', 'activityId'], ['activityStandards', 'activityId']]
    },

    // R5 fix 1: the delete guards the deleting device's screens apply (Skills → Delete, Settings →
    // Classes → Delete), checked again on the device that receives the deletion. A guarded row is
    // kept, counted (deletionsRefused) and its listing revoked, so the other device gets it back.
    GUARDS: {
        skills: async id => {
            const k = deletionLog.idKeys(id);
            return (await db.skillObservations.where('skillId').anyOf(k).count()) + (await db.skillLevels.where('skillId').anyOf(k).count()) > 0;
        },
        classes: async id => {
            const k = deletionLog.idKeys(id);
            return (await db.students.where('classId').anyOf(k).count()) + (await db.teams.where('classId').anyOf(k).count())
                + (await db.activities.where('classId').anyOf(k).count()) > 0;
        }
    },

    // An id as both a number and a string (ids are stored both ways, P20 finding 7)
    idKeys: function(id) {
        const keys = [id];
        if (typeof id === 'number') keys.push(String(id));
        else if (/^\d+$/.test(String(id))) keys.push(Number(id));
        return keys;
    },

    // R5 fix 4: a list entry's stamp is never older than the entry it replaces, so a revoke or a
    // re-delete wins even when this device's clock is behind the other device's
    stamp: function(old) {
        const now = Date.now();
        const prev = old && old.updatedAt ? Date.parse(old.updatedAt) : NaN;
        return new Date(isNaN(prev) ? now : Math.max(now, prev + 1)).toISOString();
    },

    key: function(table, uid) { return this.PREFIX + table + ':' + uid; },
    isKey: function(key) { return typeof key === 'string' && key.startsWith(this.PREFIX); },
    isActive: function(row) {
        const v = row && row.value;
        return !!(v && typeof v.table === 'string' && typeof v.uid === 'string' && !v.revokedAt);
    },
    tooOld: function(row) {
        const at = row && row.value && row.value.at;
        return !!at && (Date.now() - new Date(at).getTime()) > this.KEEP_DAYS * 86400000;
    },
    // Permanently Delete keeps a student only as this: no name, email, anonId or anything else
    STUDENT_TOMBSTONE_FIELDS: ['id', 'uid', 'deletedAt', 'permanentlyDeleted', 'permanentlyDeletedAt', 'status', 'createdAt', 'updatedAt'],
    studentTombstone: function(s) {
        const out = {};
        for (const f of this.STUDENT_TOMBSTONE_FIELDS) if (s && s[f] !== undefined) out[f] = s[f];
        return out;
    },

    tracked: function(table) {
        return typeof identity !== 'undefined' && identity.carriesUid(table) && !syncHooks.LOCAL_TABLES.includes(table);
    },

    _loadPending: function() {
        try { const v = JSON.parse(appStorage.local.getItem(this.PENDING_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
    },
    _savePending: function(list) {
        try {
            if (list.length) appStorage.local.setItem(this.PENDING_KEY, JSON.stringify(list));
            else appStorage.local.removeItem(this.PENDING_KEY);
        } catch (e) { /* storage full: the transaction's own list still writes them */ }
    },
    _dropPending: function(entries) {
        const gone = new Set(entries.map(e => e.table + ':' + e.uid));
        this._savePending(this._loadPending().filter(e => !gone.has(e.table + ':' + e.uid)));
    },

    // From the deleting hook (non-bulk deletes only)
    capture: function(table, obj, trans) {
        if (!obj || !obj.uid || !this.tracked(table)) return;
        const entry = { table, uid: String(obj.uid) };
        this._savePending([...this._loadPending(), entry]);
        let top = trans;
        while (top && top.parent) top = top.parent;
        try {
            if (top && !top.__deletions) {
                const list = top.__deletions = [];
                top.on('complete', () => { this.flush(list).catch(e => console.error('Deletion list: write failed', e)); });
                top.on('abort', () => this._dropPending(list));
            }
            if (top) { top.__deletions.push(entry); return; }
        } catch (e) { /* no transaction events: written by flushPending below */ }
        setTimeout(() => this.flushPending().catch(() => {}), 1000);
    },

    // Writes deletions to the list, for rows that are really gone. An entry already on the list
    // stays as it is (so a perm flag isn't lost). opts.perm marks Permanently Delete's rows.
    flush: async function(entries, opts) {
        if (!entries || !entries.length) return 0;
        const perm = !!(opts && opts.perm);
        const now = new Date().toISOString();
        let written = 0;
        const tables = [...new Set(entries.map(e => e.table))].filter(t => this.tracked(t));
        await db.transaction('rw', [db.settings, ...tables.map(t => db.table(t))], async () => {
            for (const e of entries) {
                if (!this.tracked(e.table)) continue;
                if (await db.table(e.table).where('uid').equals(e.uid).count()) continue;   // not gone (an undone save)
                const key = this.key(e.table, e.uid);
                const old = await db.settings.get(key);
                if (old && this.isActive(old) && !(perm && !old.value.perm)) continue;
                const value = { table: e.table, uid: e.uid, at: (old && this.isActive(old) && old.value.at) || now };
                if (perm || (old && old.value && old.value.perm && this.isActive(old))) value.perm = true;
                await db.settings.put({ key, value, updatedAt: this.stamp(old) });
                written++;
            }
        });
        this._dropPending(entries);
        if (written && perm) autoBackup.scrubSoon();
        return written;
    },

    // Leftovers from a close between a delete and its write (at start)
    flushPending: async function() {
        const list = this._loadPending();
        if (list.length) await this.flush(list);
    },

    // A restore brought these rows back: the deletion no longer holds, on either device
    revoke: async function(entries) {
        const now = new Date().toISOString();
        let n = 0;
        await db.transaction('rw', db.settings, async () => {
            for (const e of entries) {
                const key = this.key(e.table, e.uid);
                const old = await db.settings.get(key);
                if (old && !this.isActive(old) && !(e.after && String(e.after) > String(old.updatedAt || ''))) continue;
                // e.after: the stamp of the entry this revokes, when a restore or Replace All has
                // already replaced the list (the other device still holds that entry)
                const beat = (old && String(old.updatedAt || '') > String(e.after || '')) ? old : { updatedAt: e.after };
                const stamp = this.stamp(beat);
                await db.settings.put({ key, value: { table: e.table, uid: e.uid, at: (old && old.value && old.value.at) || now, revokedAt: stamp }, updatedAt: stamp });
                n++;
            }
        });
        return n;
    },

    // table → Set of uids, from settings rows (only the active ones)
    activeSets: function(rows) {
        const out = new Map();
        for (const r of rows || []) {
            if (!r || !this.isKey(r.key) || !this.isActive(r)) continue;
            if (!out.has(r.value.table)) out.set(r.value.table, new Set());
            out.get(r.value.table).add(r.value.uid);
        }
        return out;
    },

    // Inside a bulk transaction over every table: deletes this device's rows on the list, and their
    // children (CASCADE), except rows a guard keeps (GUARDS). Returns { removed, children, refused }:
    // children to add to the list, refused entries to revoke.
    applyLocal: async function(sets) {
        let removed = 0;
        const children = [];
        const refused = [];
        const queue = [];
        for (const [table, uids] of sets) {
            if (!this.tracked(table)) continue;
            for (const uid of uids) {
                const rows = await db.table(table).where('uid').equals(uid).toArray();
                for (const r of rows) queue.push([table, r]);
            }
        }
        while (queue.length) {
            const [table, row] = queue.shift();
            if (!(await db.table(table).get(row.id))) continue;
            if (this.GUARDS[table] && await this.GUARDS[table](row.id)) {
                if (row.uid) refused.push({ table, uid: row.uid });
                continue;
            }
            await db.table(table).delete(row.id);
            removed++;
            for (const [child, kids] of await this.childrenOf(table, [row.id])) {
                for (const k of kids) {
                    queue.push([child, k]);
                    if (k.uid && !(sets.get(child) && sets.get(child).has(k.uid))) children.push({ table: child, uid: k.uid });
                }
            }
        }
        return { removed, children, refused };
    },

    // Deletes rows with their children (on this device, recorded by the hook). Used by Full Edit's
    // checkpoint removal; runs inside the caller's transaction when it has one.
    removeWithChildren: async function(table, ids) {
        for (const id of ids) {
            for (const [child, kids] of await this.childrenOf(table, [id])) await this.removeWithChildren(child, kids.map(k => k.id));
            await db.table(table).delete(id);
        }
    },

    // [[childTable, rows]] of the CASCADE children of these ids (every CASCADE field is indexed)
    childrenOf: async function(table, ids) {
        const out = [];
        const keys = [];
        for (const id of ids) { keys.push(id); if (typeof id === 'number') keys.push(String(id)); else if (/^\d+$/.test(String(id))) keys.push(Number(id)); }
        for (const [child, field] of (this.CASCADE[table] || [])) {
            const rows = await db.table(child).where(field).anyOf(keys).toArray();
            if (rows.length) out.push([child, rows]);
        }
        return out;
    },

    // [[table, rows]]: every row that points at one of these ids of `target`, from the identity
    // registry (plain and typed references), so a reference added later is covered without a change here
    rowsPointingAt: async function(target, ids) {
        const want = new Set([...ids].map(String));
        const hit = v => v !== null && v !== undefined && want.has(String(v));
        const out = [];
        for (const [t, fields] of Object.entries(identity.REFS)) {
            if (t === target) continue;
            const fs = Object.keys(fields).filter(f => fields[f] === target);
            if (!fs.length) continue;
            const rows = (await db.table(t).toArray()).filter(r => fs.some(f => hit(r[f])));
            if (rows.length) out.push([t, rows]);
        }
        for (const [t, spec] of Object.entries(identity.TYPED)) {
            const types = Object.keys(spec.types).filter(k => spec.types[k] === target);
            const rows = (await db.table(t).toArray()).filter(r => types.includes(r[spec.typeField]) && hit(r[spec.idField]));
            if (rows.length) out.push([t, rows]);
        }
        return out;
    },

    // After a merge, inside its bulk transaction: rows here that still point at a permanently deleted
    // student or team, or belong to a permanently deleted assignment, go too (this device made them
    // before it had the deletion). Returns [{ table, uid }] for the list.
    // R5 fix 2: rows pointing at a student come back as { perm } (written with perm: true, so the
    // stored snapshots drop them too), with this device's activity-log lines about the student.
    cascadeTombstones: async function() {
        const out = [];
        const perm = [];
        let into = out;
        const drop = async (t, rows) => {
            for (const r of rows) {
                await db.table(t).delete(r.id);
                if (r.uid && this.tracked(t)) into.push({ table: t, uid: r.uid });
            }
        };
        // Only tombstones made by this release's Permanently Delete (permanentlyDeletedAt): rows left by
        // older ones are s630's clean-up, on her word
        const permIds = async t => (await db.table(t).toArray()).filter(r => r.permanentlyDeleted && r.permanentlyDeletedAt).map(r => r.id);
        for (const target of ['students', 'teams']) {
            const ids = await permIds(target);
            into = target === 'students' ? perm : out;
            if (ids.length) for (const [t, rows] of await this.rowsPointingAt(target, ids)) await drop(t, rows);
            if (ids.length && target === 'students') await this.dropStudentLog(ids);
        }
        into = out;
        const acts = await permIds('activities');
        if (acts.length) {
            const cps = [];
            for (const [t, rows] of await this.childrenOf('activities', acts)) { if (t === 'checkpoints') cps.push(...rows.map(r => r.id)); await drop(t, rows); }
            if (cps.length) for (const [t, rows] of await this.childrenOf('checkpoints', cps)) await drop(t, rows);
        }
        return { out, perm };
    },

    // The activity log's lines about these students ("Added student <name>"…). The log is this
    // device's only (never synced), so each device clears its own.
    STUDENT_LOG_TYPES: ['student', 'students'],
    isStudentLog: function(row, ids) {
        return !!row && this.STUDENT_LOG_TYPES.includes(row.entityType) && ids.has(String(row.entityId));
    },
    dropStudentLog: async function(ids) {
        const want = new Set([...ids].map(String));
        const rows = (await db.activityLog.toArray()).filter(r => this.isStudentLog(r, want));
        if (rows.length) await db.activityLog.bulkDelete(rows.map(r => r.id));
        return rows.length;
    },

    // Entries older than KEEP_DAYS leave the list (at start)
    prune: async function() {
        const old = (await db.settings.toArray()).filter(r => this.isKey(r.key) && this.tooOld(r)).map(r => r.key);
        if (!old.length) return 0;
        await db.transaction('rw', db.settings, async () => {
            syncHooks.markBulk();   // the other device prunes by the same rule
            await db.settings.bulkDelete(old);
        });
        return old.length;
    },

    start: async function() {
        try { await this.flushPending(); await this.prune(); } catch (e) { console.error('Deletion list: start failed', e); }
        if (appStorage.local.getItem(autoBackup.SCRUB_KEY)) autoBackup.scrubSoon();
    }
};
syncHooks.install();

// Re-push when coming back online if there are pending changes
window.addEventListener('online', () => {
    if (driveSync._dirty) {
        console.log('Drive sync: back online, pushing pending changes');
        driveSync.push();
    }
});
async function driveSyncNow() {
    // B03 (map row #260): in the beta, Sync Now opens the Refresh sheet instead of a merge
    if (betaCopy.isBeta()) return betaCopy.openRefresh();
    ui.showToast('Syncing...', 'info');
    const resultEl = document.getElementById('drive-sync-now-result');
    if (resultEl) resultEl.textContent = 'Syncing…';

    // ── Download first (plan row 1-14, i093): on a device with older data, uploading first
    //    would put that older copy on Drive before fetching the newer one. ──
    let pullMsg;
    let pullOk = true;
    driveSync._lastUnresolved = 0;   // P20
    try {
        const pullResult = await driveSyncPull.checkOnLoad({ manual: true });
        if (pullResult === 'deferred') {
            // i255: the update bar is reloading the app; the new version syncs when it opens
            ui.showToast('ShopFlow is updating. Sync again after it reloads.', 'info', 8000);
            if (resultEl) resultEl.textContent = '';
            return;
        }
        if (pullResult === 'applied') {
            pullMsg = '✓ Downloaded updates';
            // P20 (§8.2.1): references to records this device doesn't have are counted, never guessed
            if (driveSync._lastUnresolved > 0) pullMsg += ` · ${driveSync._lastUnresolved} reference${driveSync._lastUnresolved === 1 ? '' : 's'} to records this device doesn't have`;
        } else if (pullResult === 'none') {
            pullMsg = '✓ Nothing new to download';
        } else if (pullResult === 'queued') {
            pullMsg = 'Update received — applies when you close this form';
        } else if (pullResult === 'refused') {
            const other = syncThisDevice() === 'iPad' ? 'PC' : 'iPad';
            pullMsg = `✗ Download refused: the ${other}'s copy is from the other side of ${driveSync._lastRefusedEvent || 'the skills migration'}`;
            pullOk = false;
        } else if (pullResult === 'disabled') {
            pullMsg = '✗ Download skipped — sync not configured';
            pullOk = false;
        } else {
            pullMsg = '✗ Download failed';
            pullOk = false;
        }
    } catch (err) {
        console.error('Sync Now: pull threw', err);
        pullMsg = '✗ Download failed';
        pullOk = false;
    }

    // ── Then upload, so Drive gets this device's data including anything just downloaded ──
    // Auto-sync may already be uploading. Wait for it (it can't take longer than its time limit).
    const waitStart = Date.now();
    while (driveSync._pushing && Date.now() - waitStart < SYNC_TIMEOUT_MS + 5000) {
        await new Promise(r => setTimeout(r, 500));
    }
    driveSync._dirty = true;
    const pushOk = await driveSync.push({ manual: true });
    // B06 (fix 17): with sending off the beta says the upload did not happen, never "Uploaded"
    const pushMsg = sendWords.off() ? 'Upload stopped: sending is off' : (pushOk ? '✓ Uploaded' : '✗ Upload failed');

    const allOk = sendWords.off() ? pullOk : (pushOk && pullOk);
    const when = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    appStorage.local.setItem('last-sync-now-result', `Last Sync Now (${when}): ${pullMsg} · ${pushMsg}`);
    driveSync.updateSyncStatusUI();
    ui.showToast(pullMsg + ' · ' + pushMsg, allOk ? (sendWords.off() ? 'info' : 'success') : 'error', 8000);
}

const driveSyncPull = {
    /**
     * Called on app load. Checks Drive for newer data from the other device.
     * Applies silently if app is idle, queues it if a form is open.
     */
    checkOnLoad: async function(opts) {
        if (betaCopy.isBeta()) return 'disabled';   // B03: no pull in the beta; new data comes only by Copy in or Refresh
        if (driveSync._restoring) return 'disabled';   // 3-18: paused during a restore
        const syncEnabled = appStorage.local.getItem('drive-sync-enabled') === 'true';
        const syncPassword = appStorage.local.getItem('drive-sync-password');
        if (!syncEnabled || !syncPassword || !navigator.onLine) return 'disabled';
        if (!(opts && opts.manual) && !driveSync.autoSyncAllowed()) return 'disabled';   // 1-16 (s390): automations off

        const webhookUrl = appStorage.local.getItem('webhook_absent') ||
                            appStorage.local.getItem('webhook_wildcat');
        const webhookToken = appStorage.local.getItem('webhook_token');
        if (!webhookUrl || !webhookToken) return 'disabled';

        const deviceId = syncThisDevice();

        try {
            const response = await syncFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'load_from_drive',
                    token: webhookToken,
                    requestingDevice: deviceId
                })
            });

            const result = await response.json();
            if (result.status !== 'success') {
                if (result.status === 'no_data') {
                    console.log('Drive sync: no data from other device yet');
                    return 'none';
                }
                console.warn('Drive sync pull issue:', result.message);
                return 'failed';
            }

            // Only pull if remote is newer. Compare like with like (plan row 1-14, X29): the other
            // device's timestamp against the last timestamp we applied *from that device*, never
            // against this device's own clock. Until one has been recorded, apply (the merge is
            // newer-wins, so applying the same data twice changes nothing).
            const lastRemote = appStorage.local.getItem('last-drive-sync-remote-ts');
            if (lastRemote && result.timestamp && result.timestamp <= lastRemote) {
                console.log('Drive sync: remote data is not newer, skipping');
                return 'none';
            }

            // Decrypt and validate before doing anything
            let decryptedData;
            try {
                decryptedData = await secureStorage.decryptSync(result.encryptedData, syncPassword);   // s1070: the strict form
            } catch (decryptErr) {
                console.error('Drive sync: decryption failed or the copy was refused', decryptErr && decryptErr.message);
                const failMsg = decryptErr && decryptErr.syncRefusal ? '' + decryptErr.syncRefusal : 'Sync data found but decryption failed. Check that both devices use the same sync password.';
                ui.showToast(failMsg, 'error', 8000);
                return 'failed';
            }

            // P16 N6: a copy from the other side of the skills migration is never queued or merged
            const localEpoch = await localSyncEpoch();
            const remoteEpoch = syncEpochOf(decryptedData);
            if (localEpoch !== remoteEpoch) {
                const msg = driveSync.epochRefusalMessage(localEpoch, remoteEpoch);
                driveSync.setSyncPaused(msg);
                ui.showToast('✗ ' + msg, 'error', 12000);
                return 'refused';
            }

            // Apply silently if idle, queue if a form is open
            if (driveSync.isIdle()) {
                console.log('Drive sync: app is idle, applying pulled data silently');
                return await driveSync.applyPulledData(decryptedData, result.timestamp);
            } else {
                console.log('Drive sync: form is open, queuing pulled data for later');
                driveSync._pendingMerge = decryptedData;
                driveSync._pendingMergeTs = result.timestamp || null;
                driveSync.updateSyncStatusUI();
                return 'queued';
            }

        } catch (err) {
            console.error('Drive sync pull failed:', err);
            // Fail silently — don't interrupt app load
            return 'failed';
        }
    }
};


// ── P16 N4: "Upload only: replace this device's Drive copy" (sync off only) ──
// Sends exactly the file a normal upload sends. Nothing is downloaded or merged, sync stays off,
// and the pull clock isn't touched. Used on the skills-migration day before sync goes back on.
// P20 (§9 finding 4): options.formatReset = "Upload only (undo the cutover)". Offered only while
// this device is from before the identity cutover and the webhook has refused its upload as older
// than the Drive copy; she types UNDO. The webhook then saves and resets the stored format.
async function driveSyncUploadOnly(options) {
    const undo = !!(options && options.formatReset);
    const device = syncThisDevice();
    const stamp = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const show = msg => { appStorage.local.setItem('last-upload-only-result', msg); driveSync.updateSyncStatusUI(); };
    const refuse = msg => { ui.showToast(msg, 'error', 8000); return 'refused'; };

    if (appStorage.local.getItem('drive-sync-enabled') === 'true') return refuse('Turn sync off first; Sync Now already uploads.');
    const syncPassword = appStorage.local.getItem('drive-sync-password');
    if (!syncPassword) return refuse('No sync password is saved on this device.');
    const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
    const webhookToken = appStorage.local.getItem('webhook_token');
    if (!webhookUrl || !webhookToken) return refuse('No webhook address or token on this device.');
    if (!navigator.onLine) return refuse('This device is offline.');
    if (driveSync._pushing || driveSync._uploadOnlyRunning) return refuse('An upload is already running. Wait for it to finish.');
    if (driveSync._pendingMerge) return refuse('A downloaded update is still waiting to be applied. Close any open form, then try again.');
    if (undo) {
        if (await identity.uidMode()) return refuse('This device is from after the identity cutover, so there is nothing to undo here.');
        if (!appStorage.local.getItem('drive-sync-format-refused')) return refuse('The Drive copy has not refused this device, so a normal Upload only is enough.');
        const typed = prompt(`This puts the ${device} copy on Google Drive back to the format from before the identity cutover. Use it only to undo the cutover. Type UNDO to continue.`);
        if (typed !== 'UNDO') return refuse('Not undone: UNDO was not typed. Nothing was changed.');
    } else if (!confirm(`This replaces the ${device} copy on Google Drive with this device's data. The other device receives it the next time it syncs. Continue?`)) return 'cancelled';

    driveSync._uploadOnlyRunning = true;
    show('Upload only: uploading…');
    try {
        const data = await driveSync.buildSyncFile();
        const epoch = syncEpochOf(data);
        const encryptedJson = await secureStorage.encrypt(JSON.stringify(data), syncPassword, { compact: true });
        let result = null;
        try {
            const response = await syncFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'save_to_drive',
                    token: webhookToken,
                    encryptedData: encryptedJson,
                    deviceId: device,
                    timestamp: new Date().toISOString(),
                    schemaVersion: db.verno,
                    ...(data.syncFormat ? { syncFormat: data.syncFormat } : {}),   // P20
                    ...(undo ? { formatReset: true } : {})
                })
            });
            result = await response.json();
            driveSync.noteFormatRefusal(result);   // P20
        } catch (err) {
            console.error('Upload only: no reply', err);
            result = null;
        }
        if (result && result.status === 'success') {
            if (!sendWords.off()) appStorage.local.setItem('last-drive-sync-push', new Date().toISOString());   // B2W (i615): a stopped upload stores no push time
            show(sendWords.off() ? `Upload only (${stamp()}): Upload stopped: sending is off`
                : `Upload only (${stamp()}): ✓ ${device} copy replaced${undo ? ' (cutover undone)' : ''} · sync-epoch: ${epoch || 'none'}`);
            return 'uploaded';
        }
        // 2-04: a lost reply (after webhookFetch's retry) comes back as replyLost; it isn't a refusal
        if (result && result.status === 'error' && !result.replyLost) {
            show(`Upload only (${stamp()}): ✗ Not replaced: ${result.message || 'the script refused it'}`);
            return 'failed';
        }
        // Timeout or a non-JSON reply (i137): the upload may still have worked
        show(`Upload only (${stamp()}): No reply. The upload may still have worked. Check it from the other device with "Look at the other device's Drive copy".`);
        return 'unknown';
    } finally {
        driveSync._uploadOnlyRunning = false;
    }
}

// ── P16 N5: "Look at the other device's Drive copy (changes nothing)" ──
// Downloads and decrypts the other device's copy and only shows it: never merges, never queues,
// never sets a sync time. Works with sync on or off.
const driveSyncLook = {
    _text: '',

    run: async function() {
        const out = document.getElementById('drive-look-result');
        const show = html => { if (out) out.innerHTML = html; };
        const note = msg => { show(`<p style="font-weight: 600;">${escapeHtml(msg)}</p>`); return msg; };
        const syncPassword = appStorage.local.getItem('drive-sync-password');
        const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
        const webhookToken = appStorage.local.getItem('webhook_token');
        if (!syncPassword) return note('No sync password is saved on this device. Nothing was changed.');
        if (!webhookUrl || !webhookToken) return note('No webhook address or token on this device. Nothing was changed.');
        if (!navigator.onLine) return note('This device is offline. Nothing was changed.');

        const device = syncThisDevice();
        const other = device === 'iPad' ? 'PC' : 'iPad';
        show('<p>Fetching the ' + other + "'s copy…</p>");
        let result;
        try {
            const response = await syncFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({ action: 'load_from_drive', token: webhookToken, requestingDevice: device })
            });
            result = await response.json();
        } catch (err) {
            return note('No reply from Google. Nothing was changed. Try again in a minute.');
        }
        if (result.replyLost) return note('No reply from Google. Nothing was changed. Try again in a minute.');
        if (result.status === 'no_data') return note(`The ${other} has no Drive copy yet. Nothing was changed.`);
        if (result.status !== 'success') return note(`Couldn't fetch it: ${result.message || 'unknown error'}. Nothing was changed.`);

        let data;
        try {
            data = await secureStorage.decryptSync(result.encryptedData, syncPassword);   // s1070: the strict form
        } catch (err) {
            if (err && err.syncRefusal) return note(err.syncRefusal);
            return note("Couldn't read it (different sync password?). Nothing was changed.");
        }

        const fmt = iso => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown'; };
        const remoteEpoch = syncEpochOf(data);
        const localEpoch = await localSyncEpoch();
        const mayDiffer = new Set(['alerts', 'tasks']);
        const rows = [];
        for (const table of db.tables.slice().sort((a, b) => a.name.localeCompare(b.name))) {
            if (table.name === 'activityLog') continue;
            const here = await table.count();
            const there = Array.isArray(data[table.name]) ? data[table.name].length : 0;
            rows.push({ name: table.name, here, there, same: here === there, mayDiffer: mayDiffer.has(table.name) });
        }
        const mark = r => r.same ? '✓' : (r.mayDiffer ? '≠ (may differ)' : '≠');
        const lines = [
            `ShopFlow: the ${other}'s Drive copy (counts only) · looked at from the ${device} · ${new Date().toLocaleString('en-US')}`,
            `Whose copy: ${result.deviceId || other} · Uploaded: ${fmt(result.timestamp)} · Exported: ${fmt(data.exportDate)} · Database version: ${data.schemaVersion ?? 'unknown'}`,
            `Sync-epoch: ${remoteEpoch || 'none: from before the skills migration'} · This device: ${localEpoch || 'none'}`,
            // P20: the format the webhook holds for that copy (only a webhook with the format guard reports it)
            ...(result.syncFormat !== undefined ? [`Drive format: ${result.syncFormat}`] : []),
            '',
            ...rows.map(r => `${r.name}: this device ${r.here} · their copy ${r.there} ${mark(r)}`)
        ];
        this._text = lines.join('\n');
        show(`
            <div style="font-size: var(--font-size-body-small); margin-bottom: var(--space-sm);">
                <div><strong>Whose copy:</strong> ${escapeHtml(result.deviceId || other)}</div>
                <div><strong>Uploaded:</strong> ${escapeHtml(fmt(result.timestamp))} · <strong>Exported:</strong> ${escapeHtml(fmt(data.exportDate))} · <strong>Database version:</strong> ${escapeHtml(String(data.schemaVersion ?? 'unknown'))}</div>
                <div id="drive-look-epoch"><strong>Sync-epoch:</strong> ${escapeHtml(remoteEpoch || 'none: from before the skills migration')}${remoteEpoch !== localEpoch ? ' <strong>(differs from this device)</strong>' : ''}</div>
                ${result.syncFormat !== undefined ? `<div id="drive-look-format"><strong>Drive format:</strong> ${escapeHtml(String(result.syncFormat))}</div>` : ''}
                <div style="color: var(--color-text-secondary);">Nothing was changed on this device.</div>
            </div>
            <table class="drive-look-table" style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">
                <thead><tr style="text-align: left; border-bottom: 1px solid var(--color-border);">
                    <th style="padding: 4px 6px;">Table</th><th style="padding: 4px 6px; text-align: right;">This device</th>
                    <th style="padding: 4px 6px; text-align: right;">Their copy</th><th style="padding: 4px 6px;"></th>
                </tr></thead>
                <tbody>${rows.map(r => `<tr data-table="${r.name}" style="border-bottom: 1px solid var(--color-border);">
                    <td style="padding: 4px 6px;">${r.name}</td><td style="padding: 4px 6px; text-align: right;">${r.here}</td>
                    <td class="drive-look-there" style="padding: 4px 6px; text-align: right;">${r.there}</td><td class="drive-look-mark" style="padding: 4px 6px;">${mark(r)}</td>
                </tr>`).join('')}</tbody>
            </table>
            <button class="btn btn--secondary btn--sm" style="margin-top: var(--space-sm);" onclick="driveSyncLook.copy()">Copy</button>`);
        return 'shown';
    },

    copy: async function() {
        try {
            await navigator.clipboard.writeText(this._text);
            ui.showToast('Copied (counts only)', 'success');
        } catch (e) {
            ui.showToast('Could not copy. Take a screenshot instead.', 'warning');
        }
    }
};

// ── i255: the update bar waits while a sync download or merge is running ──
// Counts the running downloads (driveSyncPull.checkOnLoad, whatever starts it) and merges
// (driveSync.applyPulledData, also when a queued update is applied later), so
// "App updated — tap to reload" (index.html) can wait for them instead of reloading mid-write.
// Once the bar has started the reload, no new download or merge starts in this page (they return
// 'deferred'): a queued update stays unapplied and is downloaded again after the reload, because
// the pull clock hasn't moved. The bar asks for unsaved attendance marks to be saved first, so the
// reload isn't stopped by a leave-page question; if it ever were, sync waits until the next reload.
const syncWork = {
    running: 0,
    closing: false,
    busy: function() { return this.running > 0; },
    // The update bar calls this at the moment it reloads. Refuses (false) while work is running.
    startClosing: function() {
        if (this.running > 0) return false;
        this.closing = true;
        return true;
    },
    stopClosing: function() { this.closing = false; },
    track: function(owner, name) {
        const original = owner[name];
        owner[name] = async function(...args) {
            if (syncWork.closing) {
                console.log('Drive sync: the app is reloading for an update, so ' + name + ' waits for the new version');
                return 'deferred';
            }
            syncWork.running++;
            try {
                return await original.apply(this, args);
            } finally {
                syncWork.running--;
            }
        };
    }
};
syncWork.track(driveSyncPull, 'checkOnLoad');
syncWork.track(driveSync, 'applyPulledData');
// Back from the browser's page cache (the reload didn't replace this page): sync runs again
window.addEventListener('pageshow', e => { if (e.persisted) syncWork.stopClosing(); });
