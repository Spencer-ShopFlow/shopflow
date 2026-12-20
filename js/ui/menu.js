// ============================================
// Beta B10 (item i586): the menu (board C3), in place of the sidebar. A sheet opened by the header's
// menu button (B06's); Escape and a tap outside close it. Search at the top (the header's search
// button opens the same search), with chips that narrow the results (i466). Now / All classes today,
// Courses (from her classes), Shop-wide pages, the interim "More" entries for pages whose new home
// is not built yet (B15, B16, B23 remove them), Schedule today and Privacy mode.
// No inline handlers: everything is wired here with addEventListener.
// ============================================
const menuSheet = {
    _filter: 'all',

    el: function() { return document.getElementById('app-menu'); },

    isOpen: function() { const m = this.el(); return !!(m && !m.hidden); },

    open: async function(opts) {
        const m = this.el();
        if (!m) return;
        m._previousFocus = document.activeElement;
        m.hidden = false;
        document.body.classList.add('menu-open');
        const btn = document.getElementById('header-menu-btn');
        if (btn) btn.setAttribute('aria-expanded', 'true');
        await this.render();
        this.syncQuery();
        const focus = opts && opts.search ? document.getElementById('global-search') : m.querySelector('.menu-sheet__close');
        if (focus) setTimeout(() => focus.focus(), 30);
    },

    close: function() {
        const m = this.el();
        if (!m || m.hidden) return;
        m.hidden = true;
        document.body.classList.remove('menu-open');
        const btn = document.getElementById('header-menu-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
        if (typeof globalSearch !== 'undefined') globalSearch.close();
        if (m._previousFocus && m._previousFocus.focus && document.contains(m._previousFocus)) m._previousFocus.focus();
    },

    toggle: function() { return this.isOpen() ? this.close() : this.open(); },

    go: function(page) {
        this.close();
        router.navigate(page);
    },

    render: async function() {
        this.renderNow();
        await this.renderCourses();
        this.renderPrivacy();
        this.applyFilter();
    },

    renderNow: async function() {
        const now = document.getElementById('menu-now-label');
        if (!now) return;
        const p = typeof homeView !== 'undefined' ? homeView._live : null;
        if (!p) { now.textContent = 'No class right now'; return; }
        if (p === 'wildcat') { now.textContent = state.flexPeriodName || 'Wildcat'; return; }
        const cls = await homeView.classFor(p);
        now.textContent = `P${p}${cls ? ' · ' + cls.name : ''}`;
    },

    // Courses: her classes, each with its periods and course shade (never hard-coded)
    renderCourses: async function() {
        const box = document.getElementById('menu-courses');
        if (!box) return;
        const classes = (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived');
        const map = await db.settings.get('period-year-map');
        const byClass = new Map();
        Object.entries((map && map.value) || {}).forEach(([p, id]) => {
            if (id == null || id === '') return;
            const k = String(id);
            if (!byClass.has(k)) byClass.set(k, []);
            byClass.get(k).push(String(p));
        });
        box.textContent = '';
        if (!classes.length) {
            const p = document.createElement('p');
            p.className = 'menu-sheet__empty';
            p.textContent = 'No classes yet (Settings, Classes).';
            box.appendChild(p);
            return;
        }
        classes.sort((a, b) => String(a.name).localeCompare(String(b.name))).forEach(cls => {
            const periods = [...new Set((byClass.get(String(cls.id)) || []).concat((cls.periods || []).map(String)))].sort((a, b) => Number(a) - Number(b));
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'menu-sheet__item menu-sheet__course';
            b.dataset.classId = cls.id;
            const dot = document.createElement('span');
            dot.className = 'menu-sheet__shade';
            dot.style.background = courseShade(cls);
            dot.setAttribute('aria-hidden', 'true');
            const name = document.createElement('span');
            name.className = 'menu-sheet__item-text';
            name.textContent = cls.name;
            const per = document.createElement('span');
            per.className = 'menu-sheet__item-meta';
            per.textContent = periods.map(p => `P${p}`).join(', ');
            b.append(dot, name, per);
            b.addEventListener('click', () => this.openCourse(cls.id));
            box.appendChild(b);
        });
    },

    // Until the course pages exist (B15, B16): today's Assignments page for that class. The page filters
    // by the period picker's value (one of the class's periods picks the class), so set it first.
    openCourse: async function(classId) {
        this.close();
        const cls = await db.classes.get(Number(classId));
        const p = cls && (cls.periods || []).length ? String(cls.periods[0]) : null;
        const sel = document.getElementById('period-select');
        if (sel && p) {
            if (![...sel.options].some(o => o.value === p)) { const o = document.createElement('option'); o.value = p; o.textContent = `Period ${p}`; sel.appendChild(o); }
            sel.value = p;
            state.setPeriod(p);
        }
        router.navigate('activities');
    },

    renderPrivacy: function() {
        const b = document.getElementById('menu-privacy-toggle');
        if (!b) return;
        const on = privacyMode.isOn();
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.textContent = on ? 'Privacy mode: On' : 'Privacy mode: Off';
    },

    // i466 search filter chips: All, Students, Teams, Assignments, Inventory, Tasks narrow the results
    setFilter: function(kind) {
        this._filter = kind;
        document.querySelectorAll('#menu-search-chips .search-chip').forEach(c => c.setAttribute('aria-pressed', c.dataset.kind === kind ? 'true' : 'false'));
        this.applyFilter();
    },

    applyFilter: function() {
        const f = this._filter || 'all';
        document.querySelectorAll('#search-results .search-group').forEach(g => { g.hidden = !(f === 'all' || g.dataset.group === f); });
    },

    init: function() {
        const m = this.el();
        if (!m) return;
        const btn = document.getElementById('header-menu-btn');
        if (btn) btn.addEventListener('click', () => this.toggle());
        const search = document.getElementById('header-search-btn');
        if (search) search.addEventListener('click', () => this.open({ search: true }));
        m.addEventListener('click', e => {
            if (e.target === m) { this.close(); return; }
            const go = e.target.closest('[data-page]');
            if (go && m.contains(go)) { e.preventDefault(); this.go(go.dataset.page); return; }
            if (e.target.closest('.search-result-item')) setTimeout(() => this.close(), 0);
        });
        m.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.stopPropagation(); this.close(); return; }
            if (e.key === 'Tab') {
                const f = [...m.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.getClientRects().length);
                if (!f.length) return;
                const first = f[0], last = f[f.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen()) this.close(); });
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('menu-close', () => this.close());
        on('menu-now', () => { this.close(); homeView.backToNow(); });
        on('menu-all-classes', () => { this.close(); if (document.getElementById('page-dashboard').classList.contains('hidden')) router.navigate('dashboard'); homeView.chooseAll(); });
        on('menu-privacy-toggle', async () => { await pages.dashboard.togglePrivacy(); this.renderPrivacy(); });
        document.querySelectorAll('#menu-search-chips .search-chip').forEach(c => c.addEventListener('click', () => this.setFilter(c.dataset.kind)));
        const results = document.getElementById('search-results');
        if (results) new MutationObserver(() => this.applyFilter()).observe(results, { childList: true });
        // Fix 11 (B10 v2): the chips and the results box wait for a query, so no empty box sits under the field
        const field = document.getElementById('global-search');
        if (field) { ['input', 'search', 'change'].forEach(ev => field.addEventListener(ev, () => this.syncQuery())); }
        this.syncQuery();
    },

    syncQuery: function() {
        const field = document.getElementById('global-search');
        const q = !!(field && field.value.trim());
        const chips = document.getElementById('menu-search-chips');
        if (chips) chips.hidden = !q;
        const results = document.getElementById('search-results');
        if (results && !q) { results.classList.add('hidden'); }
        if (results) results.dataset.query = q ? 'true' : 'false';
    }
};
