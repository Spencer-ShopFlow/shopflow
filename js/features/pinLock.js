// ============================================
        // PIN LOCK SYSTEM
        // ============================================
        const pinLock = {
            INACTIVITY_MINUTES: 15,
            // s1070 (i473): hidden this long or more (another app, the iPad asleep) → the unlock panel on return
            HIDDEN_RELOCK_SECONDS: 60,
            // s1070: wrong entries in a row before a wait; the first wait, doubled with each further
            // wrong entry up to the longest. A right entry clears it. Kept in this device's localStorage.
            MAX_TRIES: 5,
            FIRST_WAIT_SECONDS: 30,
            MAX_WAIT_SECONDS: 300,
            _inactivityTimer: null,
            _hiddenAt: null,
            _waitTimers: {},
            // The PIN and the recovery phrase each have their own count, so the phrase stays the way out
            THROTTLES: {
                pin: { count: 'pin-fail-count', until: 'pin-wait-until', input: 'pin-input', button: 'pin-unlock-btn', note: 'pin-wait-note', error: 'pin-error-msg', panel: 'unlock' },
                recovery: { count: 'pin-recovery-fail-count', until: 'pin-recovery-wait-until', input: 'pin-recovery-input', button: 'pin-recovery-verify-btn', note: 'pin-recovery-wait-note', error: 'pin-recovery-error', panel: 'forgot' }
            },

            // Milliseconds still to wait (0: none). A stored time further ahead than the longest wait
            // (a clock that was put back, a damaged value) counts as the longest wait from now.
            waitLeft(kind) {
                const t = this.THROTTLES[kind];
                const until = Number(appStorage.local.getItem(t.until)) || 0;
                const now = Date.now();
                if (until <= now) return 0;
                const max = this.MAX_WAIT_SECONDS * 1000;
                if (until - now > max) {
                    appStorage.local.setItem(t.until, String(now + max));
                    return max;
                }
                return until - now;
            },

            waitSecondsFor(count) {
                if (count < this.MAX_TRIES) return 0;
                return Math.min(this.MAX_WAIT_SECONDS, this.FIRST_WAIT_SECONDS * Math.pow(2, count - this.MAX_TRIES));
            },

            waitWords(seconds) {
                if (seconds < 60) return `${seconds} seconds`;
                const m = Math.round(seconds / 60);
                return m === 1 ? '1 minute' : `${m} minutes`;
            },

            tooManyWords(kind) {
                const count = parseInt(appStorage.local.getItem(this.THROTTLES[kind].count), 10) || this.MAX_TRIES;
                let seconds = this.waitSecondsFor(Math.max(count, this.MAX_TRIES));
                // R9: a wait longer than the count's (one stored too far ahead, now capped) is named as it is
                const left = Math.ceil(this.waitLeft(kind) / 1000);
                if (left > seconds) seconds = left;
                return `Too many tries. Wait ${this.waitWords(seconds)}.`;
            },

            // A wrong entry: count it; from the MAX_TRIES-th on, start a wait. Returns true when waiting.
            recordFailure(kind) {
                const t = this.THROTTLES[kind];
                const count = (parseInt(appStorage.local.getItem(t.count), 10) || 0) + 1;
                appStorage.local.setItem(t.count, String(count));
                const wait = this.waitSecondsFor(count);
                if (wait <= 0) return false;
                appStorage.local.setItem(t.until, String(Date.now() + wait * 1000));
                const err = document.getElementById(t.error);
                if (err) err.textContent = this.tooManyWords(kind);
                this.renderWait(kind);
                return true;
            },

            clearFailures(kind) {
                const t = this.THROTTLES[kind];
                appStorage.local.removeItem(t.count);
                appStorage.local.removeItem(t.until);
                this.renderWait(kind);
            },

            // While waiting: the box and the button are off, and a countdown shows under the words.
            // When the wait is over both come back on and the words go.
            renderWait(kind) {
                const t = this.THROTTLES[kind];
                const left = this.waitLeft(kind);
                const input = document.getElementById(t.input);
                const btn = document.getElementById(t.button);
                const note = document.getElementById(t.note);
                if (input) input.disabled = left > 0;
                if (btn) btn.disabled = left > 0;
                clearTimeout(this._waitTimers[kind]);
                if (left > 0) {
                    const s = Math.ceil(left / 1000);
                    if (note) note.textContent = `Try again in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.`;
                    this._waitTimers[kind] = setTimeout(() => this.renderWait(kind), Math.min(1000, left));
                } else {
                    if (note) note.textContent = '';
                    const err = document.getElementById(t.error);
                    if (err && err.textContent.startsWith('Too many tries')) err.textContent = '';
                }
            },

            // Hash a string using SHA-256 via WebCrypto
            async hash(text) {
                const input = text.toLowerCase().trim();

                // Use Web Crypto if available (HTTPS), otherwise use a simple hash
                if (window.crypto && window.crypto.subtle) {
                    try {
                        const encoder = new TextEncoder();
                        const data = encoder.encode(input);
                        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
                        const hashArray = Array.from(new Uint8Array(hashBuffer));
                        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
                    } catch (e) {
                        console.warn('PIN hash: crypto.subtle failed, using fallback hash. This PIN may not match across contexts.', e);
                        // Fall through to simple hash
                    }
                }

                return this.simpleHash(input);
            },

            // The old fallback hash for HTTP contexts ('simple-' + 32-bit hex)
            simpleHash(text) {
                const input = String(text).toLowerCase().trim();
                let hash = 0;
                for (let i = 0; i < input.length; i++) {
                    const char = input.charCodeAt(i);
                    hash = ((hash << 5) - hash) + char;
                    hash = hash & hash; // Convert to 32-bit integer
                }
                return 'simple-' + Math.abs(hash).toString(16).padStart(8, '0');
            },

            // s1070 part 6 (i473, D-048 A): the PIN and the recovery phrase are stored as
            // { v: 2, salt, iterations, hash }: PBKDF2 SHA-256 with a 16-byte random salt. The old
            // forms (unsalted SHA-256 hex, and the 'simple-' fallback) are still accepted, and after a
            // correct entry they are replaced by v2. If making v2 fails, the old hash stays (no lockout).
            // Both stay in this device's localStorage only, as before.
            KDF_ITERATIONS: 210000,

            _b64(bytes) { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); },
            _unb64(text) { const s = atob(text); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; },

            // The v2 record, read from what is stored; null for an old form or anything unreadable
            parseV2(stored) {
                if (typeof stored !== 'string' || stored.charAt(0) !== '{') return null;
                try {
                    const r = JSON.parse(stored);
                    if (!r || r.v !== 2 || typeof r.salt !== 'string' || typeof r.hash !== 'string' || !(r.iterations >= 1)) return null;
                    return r;
                } catch (e) { return null; }
            },

            // PBKDF2 SHA-256 of the entry (lower-cased and trimmed, as hash() does), hex
            async derive(text, saltBytes, iterations) {
                const input = String(text).toLowerCase().trim();
                const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(input), 'PBKDF2', false, ['deriveBits']);
                const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, key, 256);
                return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
            },

            // What to store for a new PIN or phrase: v2, or the old form when this browser can't make v2
            async makeStored(text) {
                try {
                    if (!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues)) throw new Error('no Web Crypto');
                    const salt = crypto.getRandomValues(new Uint8Array(16));
                    const hash = await this.derive(text, salt, this.KDF_ITERATIONS);
                    return JSON.stringify({ v: 2, salt: this._b64(salt), iterations: this.KDF_ITERATIONS, hash });
                } catch (e) {
                    console.warn('PIN: the salted hash could not be made here; the older hash is used', e && e.message);
                    return this.hash(text);
                }
            },

            // Does the entry match what is stored (v2 or an old form)? Never throws.
            async matches(text, stored) {
                if (!stored) return false;
                const v2 = this.parseV2(stored);
                try {
                    if (v2) return (await this.derive(text, this._unb64(v2.salt), v2.iterations)) === v2.hash;
                    if (stored.indexOf('simple-') === 0) return this.simpleHash(text) === stored;
                    return (await this.hash(text)) === stored;
                } catch (e) {
                    console.warn('PIN: check failed', e && e.message);
                    return false;
                }
            },

            // After a correct entry: replace an old form with v2. Written only if the new record is v2
            // and checks against the same entry; otherwise the old hash stays.
            async upgradeStored(key, text) {
                try {
                    const stored = appStorage.local.getItem(key);
                    if (!stored || this.parseV2(stored)) return false;
                    const next = await this.makeStored(text);
                    if (!this.parseV2(next) || !(await this.matches(text, next))) return false;
                    if (appStorage.local.getItem(key) !== stored) return false;
                    appStorage.local.setItem(key, next);
                    return true;
                } catch (e) {
                    console.warn('PIN: upgrade skipped; the older hash stays', e && e.message);
                    return false;
                }
            },

            // Check if a PIN has been set
            isConfigured() {
                return !!appStorage.local.getItem('pin-hash');
            },

            // Show the lock screen with a specific panel
            showPanel(panel) {
                const screen = document.getElementById('pin-lock-screen');
                screen.style.display = 'flex';
                document.getElementById('app').style.display = 'none';
                // 1-16 (s390): until now only the PIN screen could show (index.html, html.pin-pending)
                document.documentElement.classList.remove('pin-pending');

                // Hide all panels
                ['unlock', 'setup', 'forgot', 'reset'].forEach(p => {
                    const el = document.getElementById(`pin-panel-${p}`);
                    if (el) el.style.display = 'none';
                });

                // Show requested panel
                const target = document.getElementById(`pin-panel-${panel}`);
                if (target) target.style.display = 'block';

                // Clear inputs and errors for the shown panel
                const inputs = target.querySelectorAll('input');
                inputs.forEach(i => i.value = '');
                const err = target.querySelector('[id$="-error"], [id$="-msg"]');
                if (err) err.textContent = '';

                // s1070: a wait still running (also after a reload) shows its words and countdown
                for (const kind of Object.keys(this.THROTTLES)) {
                    if (this.THROTTLES[kind].panel !== panel) continue;
                    if (this.waitLeft(kind) > 0) {
                        const err = document.getElementById(this.THROTTLES[kind].error);
                        if (err) err.textContent = this.tooManyWords(kind);
                    }
                    this.renderWait(kind);
                }

                // Focus first input
                const first = target.querySelector('input');
                if (first) setTimeout(() => first.focus(), 100);
            },

            // Unlock the app
            unlock() {
                document.getElementById('pin-lock-screen').style.display = 'none';
                document.getElementById('app').style.display = '';
                document.documentElement.classList.remove('pin-pending');
                this.resetInactivityTimer();
            },

            // Check on app load — show setup or lock screen
            async init() {
                this.wireButtons();
                if (!this.isConfigured()) {
                    this.showPanel('setup');
                } else {
                    this.showPanel('unlock');
                }
                this.startInactivityWatcher();
            },

            // Beta B24 (rows #1-#4): the lock screens' buttons, wired once (no inline handlers)
            wireButtons() {
                const screen = document.getElementById('pin-lock-screen');
                if (!screen || screen.dataset.wired === '1') return;
                screen.dataset.wired = '1';
                const acts = {
                    unlock: () => this.attemptUnlock(), forgot: () => this.showPanel('forgot'), setup: () => this.saveNewPin(),
                    verify: () => this.verifyRecovery(), back: () => this.showPanel('unlock'), reset: () => this.saveResetPin()
                };
                screen.addEventListener('click', e => {
                    const b = e.target.closest('button[data-pin-act]');
                    if (b && !b.disabled && acts[b.dataset.pinAct]) acts[b.dataset.pinAct]();
                });
            },

            // Attempt to unlock with entered PIN
            async attemptUnlock() {
                const input = document.getElementById('pin-input').value;
                const errorEl = document.getElementById('pin-error-msg');

                // s1070: during a wait nothing is checked, not even the right PIN
                if (this.waitLeft('pin') > 0) {
                    errorEl.textContent = this.tooManyWords('pin');
                    this.renderWait('pin');
                    return;
                }

                if (input.length !== 4) {
                    errorEl.textContent = 'PIN must be 4 digits.';
                    return;
                }

                const storedHash = appStorage.local.getItem('pin-hash');

                if (await this.matches(input, storedHash)) {
                    errorEl.textContent = '';
                    await this.upgradeStored('pin-hash', input);   // part 6: an old hash becomes v2
                    this.clearFailures('pin');
                    this.clearFailures('recovery');   // R9: the right PIN also clears old wrong-phrase counts
                    this.unlock();
                } else {
                    document.getElementById('pin-input').value = '';
                    if (this.recordFailure('pin')) return;
                    errorEl.textContent = 'Incorrect PIN. Try again.';
                    document.getElementById('pin-input').focus();
                }
            },

            // Save PIN for the first time
            async saveNewPin() {
                const pin = document.getElementById('pin-setup-pin').value;
                const confirmPin = document.getElementById('pin-setup-confirm').value;
                const recovery = document.getElementById('pin-setup-recovery').value.trim();
                const errorEl = document.getElementById('pin-setup-error');

                if (!/^\d{4}$/.test(pin)) {
                    errorEl.textContent = 'PIN must be exactly 4 digits.';
                    return;
                }
                if (pin !== confirmPin) {
                    errorEl.textContent = 'PINs do not match.';
                    return;
                }
                if (recovery.length < 3) {
                    errorEl.textContent = 'Recovery phrase must be at least 3 characters.';
                    return;
                }

                appStorage.local.setItem('pin-hash', await this.makeStored(pin));
                appStorage.local.setItem('pin-recovery-hash', await this.makeStored(recovery));
                this.clearFailures('pin');
                this.clearFailures('recovery');

                errorEl.textContent = '';
                this.unlock();
            },

            // Verify recovery phrase on forgot PIN screen
            async verifyRecovery() {
                const input = document.getElementById('pin-recovery-input').value;
                const errorEl = document.getElementById('pin-recovery-error');
                // s1070: the phrase has its own count and wait, separate from the PIN's
                if (this.waitLeft('recovery') > 0) {
                    errorEl.textContent = this.tooManyWords('recovery');
                    this.renderWait('recovery');
                    return;
                }
                const storedHash = appStorage.local.getItem('pin-recovery-hash');

                if (await this.matches(input, storedHash)) {
                    errorEl.textContent = '';
                    await this.upgradeStored('pin-recovery-hash', input);   // part 6
                    this.clearFailures('recovery');
                    this.showPanel('reset');
                } else {
                    document.getElementById('pin-recovery-input').value = '';
                    if (this.recordFailure('recovery')) return;
                    errorEl.textContent = 'Recovery phrase incorrect. Try again.';
                }
            },

            // Save reset PIN after recovery
            async saveResetPin() {
                const newPin = document.getElementById('pin-reset-new').value;
                const confirmPin = document.getElementById('pin-reset-confirm').value;
                const recovery = document.getElementById('pin-reset-recovery').value.trim();
                const errorEl = document.getElementById('pin-reset-error');

                if (!/^\d{4}$/.test(newPin)) {
                    errorEl.textContent = 'PIN must be exactly 4 digits.';
                    return;
                }
                if (newPin !== confirmPin) {
                    errorEl.textContent = 'PINs do not match.';
                    return;
                }
                if (recovery.length < 3) {
                    errorEl.textContent = 'Recovery phrase must be at least 3 characters.';
                    return;
                }

                appStorage.local.setItem('pin-hash', await this.makeStored(newPin));
                appStorage.local.setItem('pin-recovery-hash', await this.makeStored(recovery));
                this.clearFailures('pin');
                this.clearFailures('recovery');

                errorEl.textContent = '';
                ui.showToast('PIN updated successfully!', 'success');
                this.unlock();
            },

            // Change PIN from Settings
            async changePin() {
                const current = document.getElementById('settings-pin-current').value;
                const newPin = document.getElementById('settings-pin-new').value;
                const confirmPin = document.getElementById('settings-pin-confirm').value;
                const recovery = document.getElementById('settings-pin-recovery').value.trim();
                const errorEl = document.getElementById('settings-pin-error');

                const storedHash = appStorage.local.getItem('pin-hash');

                if (!(await this.matches(current, storedHash))) {
                    errorEl.textContent = 'Current PIN is incorrect.';
                    return;
                }
                if (!/^\d{4}$/.test(newPin)) {
                    errorEl.textContent = 'New PIN must be exactly 4 digits.';
                    return;
                }
                if (newPin !== confirmPin) {
                    errorEl.textContent = 'New PINs do not match.';
                    return;
                }
                if (recovery.length < 3) {
                    errorEl.textContent = 'Recovery phrase must be at least 3 characters.';
                    return;
                }

                appStorage.local.setItem('pin-hash', await this.makeStored(newPin));
                appStorage.local.setItem('pin-recovery-hash', await this.makeStored(recovery));

                // Clear inputs
                ['settings-pin-current', 'settings-pin-new', 'settings-pin-confirm', 'settings-pin-recovery']
                    .forEach(id => document.getElementById(id).value = '');
                errorEl.textContent = '';
                ui.showToast('PIN changed successfully!', 'success');
            },

            // Inactivity timer — re-lock after 15 minutes
            resetInactivityTimer() {
                clearTimeout(this._inactivityTimer);
                this._inactivityTimer = setTimeout(() => {
                    this.showPanel('unlock');
                }, this.INACTIVITY_MINUTES * 60 * 1000);
            },

            startInactivityWatcher() {
                if (this._watcherStarted) return;
                this._watcherStarted = true;
                ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach(event => {
                    document.addEventListener(event, () => {
                        // Only reset timer if app is currently unlocked
                        if (document.getElementById('pin-lock-screen').style.display === 'none') {
                            this.resetInactivityTimer();
                        }
                    }, { passive: true });
                });
                // s1070: re-lock when the app comes back after HIDDEN_RELOCK_SECONDS or more hidden.
                // The lock only covers the page (as the inactivity lock does): nothing typed is lost.
                document.addEventListener('visibilitychange', () => this.onVisibilityChange());
            },

            onVisibilityChange() {
                const screen = document.getElementById('pin-lock-screen');
                const unlocked = !!screen && screen.style.display === 'none';
                if (document.visibilityState === 'hidden') {
                    this._hiddenAt = unlocked ? Date.now() : null;
                    return;
                }
                const hiddenAt = this._hiddenAt;
                this._hiddenAt = null;
                if (hiddenAt === null || !unlocked || !this.isConfigured()) return;
                if (Date.now() - hiddenAt >= this.HIDDEN_RELOCK_SECONDS * 1000) this.showPanel('unlock');
            }
        };

        // ============================================
        // STORAGE PERSISTENCE
        // Asks the browser to protect this site's
        // data from being silently evicted.
        // ============================================
        async function requestStoragePersistence() {
            if (!navigator.storage || !navigator.storage.persist) return;
            const isPersisted = await navigator.storage.persisted();
            if (!isPersisted) {
                const granted = await navigator.storage.persist();
                if (granted) {
                    console.log('✓ Storage persistence granted — data protected from eviction.');
                } else {
                    console.warn('Storage persistence denied — data may be cleared by browser.');
                }
            }
        }