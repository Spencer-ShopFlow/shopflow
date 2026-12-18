// ----------------------------------------
// INVENTORY PAGE
// Beta B21 (item i588): boards H1 (the list: tiles, stations, filters, sections), H2 (one item:
// who has them, check out) and H3 (the shopping list, i458's new home). Three views inside
// #page-inventory: #inventory-main, #inventory-item and #inventory-shopping. No inline handlers:
// every control is wired once, in init(), with addEventListener.
// Locations are her shop's section letters only (Section A to Section S, spots like A1): the
// stored location is read by sectionOf() and never rewritten by code.
// ----------------------------------------
pages.inventory = {
    currentFilter: 'all',
    currentSection: '',
    searchQuery: '',
    view: 'main',          // 'main' (H1), 'item' (H2) or 'shopping' (H3)
    itemId: null,          // the item H2 shows
    _wired: false,

    // ---- the section rule (B21-1): trim, uppercase, then match in full; anything else is "No section yet" ----
    SECTION_RE: /^(SECTION\s+)?([A-S])\s*-?\s*(\d+)?$/,
    NO_SECTION: 'No section yet',
    sectionOf: function(location) {
        const m = this.SECTION_RE.exec(String(location == null ? '' : location).trim().toUpperCase());
        if (!m) return null;
        return { letter: m[2], spot: m[3] ? m[2] + String(Number(m[3])) : '' };
    },
    // How a location reads on screen: "A1", "Section A", or the stored text as it is
    whereText: function(item) {
        const s = this.sectionOf(item.location);
        if (s) return s.spot || ('Section ' + s.letter);
        return String(item.location || '').trim();
    },
    TYPE_WORDS: { tools: 'Tool', materials: 'Material', electronics: 'Electronics', safety: 'Safety', other: 'Other' },
    typeWord: function(item) { return this.TYPE_WORDS[item.category] || 'Other'; },
    // Today's check-out rule: every item that is not a material asks about certification (modals.submitCheckout)
    asksCert: function(item) { return item.category !== 'materials'; },

    // ---- one read of the tables the page shows ----
    load: async function() {
        const items = excludeDeleted(await db.inventory.toArray());
        const checkouts = await db.checkouts.toArray();
        const active = checkouts.filter(c => !c.returnedAt);
        const certs = await db.certifications.toArray();
        return { items, checkouts, active, certs };
    },

    // The tiles' counts (rows #206, #214, #51), from today's data
    tileCounts: function(d, issues) {
        const now = new Date();
        const live = new Set(d.items.map(i => i.id));
        const out = d.active.filter(c => live.has(c.itemId));
        const late = out.filter(c => c.dueDate && dueMoment(c.dueDate) && dueMoment(c.dueDate) < now).length;
        const low = d.items.filter(i => inventoryLow(i, d.checkouts)).length;
        const letters = [...new Set(d.items.map(i => this.sectionOf(i.location)).filter(Boolean).map(s => s.letter))].sort();
        const unplaced = d.items.filter(i => !this.sectionOf(i.location)).length;
        return { out: out.length, late, low, issues: issues.length, items: d.items.length, letters, unplaced };
    },

    // Station issues (row #51): today's End class checks marked Needs Work, as the old dashboard listed them
    stationIssues: async function() {
        const today = getTodayString();
        const rows = (await db.stationCheckouts.where('date').equals(today).toArray()).filter(c => c.status === 'needs-work');
        const teams = await db.teams.toArray();
        return rows.map(c => ({ ...c, team: teams.find(t => t.id === c.teamId) })).filter(c => c.team);
    },

    // The period "now", by the bell as home does; else the pages' period filter
    nowPeriod: async function() {
        try {
            const pick = await homeView.pick();
            if (pick && pick.period) return String(pick.period);
        } catch (e) { /* home not ready yet */ }
        const sel = document.getElementById('period-select');
        return sel && sel.value ? String(sel.value) : null;
    },

    init: function() {
        if (this._wired) return;
        this._wired = true;
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('inventory-add-btn', () => modals.showAddInventoryItem());
        on('inventory-shopping-list-btn', () => this.showShoppingList());
        on('inventory-import-btn', () => { const f = document.getElementById('update-equipment-file'); if (f) f.click(); });
        on('inventory-item-back', () => this.showMain());
        on('inventory-item-edit', () => { if (this.itemId != null) modals.showEditInventoryItem(this.itemId); });
        on('inventory-item-checkout', () => { if (this.itemId != null) modals.showCheckoutModal(this.itemId); });
        on('shopping-list-back', () => this.hideShoppingList());
        on('shopping-list-copy', () => this.copyShoppingList());
        on('shopping-list-print', () => this.printShoppingList());
        document.querySelectorAll('#page-inventory .inventory-filter-btn').forEach(btn =>
            btn.addEventListener('click', () => this.setFilter(btn.dataset.filter)));
        const sec = document.getElementById('inventory-section-filter');
        if (sec) sec.addEventListener('change', () => { this.currentSection = sec.value; this.renderList(); });
        const search = document.getElementById('inventory-search');
        if (search) search.addEventListener('input', e => { this.searchQuery = e.target.value.toLowerCase().trim(); this.renderList(); });
        const grid = document.getElementById('inventory-grid');
        if (grid) grid.addEventListener('click', e => {
            const row = e.target.closest('.inventory-row');
            if (row) this.openItem(Number(row.dataset.itemId));
        });
        const holders = document.getElementById('checkouts-container');
        if (holders) holders.addEventListener('click', e => {
            const b = e.target.closest('.inventory-checkin');
            if (b) modals.checkIn(Number(b.dataset.checkoutId));
        });
        const stations = document.getElementById('station-issues-list');
        if (stations) stations.addEventListener('click', e => {
            const b = e.target.closest('.station-resolve');
            if (b) this.resolveStationIssue(Number(b.dataset.checkoutId));
        });
    },

    // Entering the page from the menu shows H1 (router)
    enter: function() {
        this.view = 'main';
        return this.render();
    },

    showView: function(view) {
        this.view = view;
        for (const [v, id] of [['main', 'inventory-main'], ['item', 'inventory-item'], ['shopping', 'inventory-shopping']]) {
            const el = document.getElementById(id);
            if (el) el.classList.toggle('hidden', v !== view);
        }
    },

    showMain: function() {
        this.itemId = null;
        this.showView('main');
        return this.renderMain();
    },

    // Every caller (saves, check-in, imports) re-draws the view that is open
    render: async function() {
        this.init();
        if (this.view === 'item' && this.itemId != null) { this.showView('item'); return this.renderItem(); }
        if (this.view === 'shopping') { this.showView('shopping'); return this.renderShopping(); }
        this.showView('main');
        return this.renderMain();
    },

    // ---- H1 ----
    renderMain: async function() {
        try {
            const d = await this.load();
            const issues = await this.stationIssues();
            const t = this.tileCounts(d, issues);
            const tile = (id, n, note) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.querySelector('.stat-tile__number').textContent = String(n);
                el.querySelector('.stat-tile__note').textContent = note;
            };
            tile('inventory-tile-out', t.out, t.late ? `${t.late} past ${t.late === 1 ? 'its' : 'their'} return date` : 'none past the return date');
            tile('inventory-tile-low', t.low, 'at or below reorder');
            // B21-2: there is no record of which team has a station, so the tile counts open station issues
            tile('inventory-tile-stations', t.issues, t.issues ? 'need work, from End class today' : 'none open today');
            tile('inventory-tile-items', t.items, t.letters.length
                ? (t.unplaced ? `${t.unplaced} not in a section yet` : (t.letters.length === 1 ? `in section ${t.letters[0]}` : `in sections ${t.letters[0]} to ${t.letters[t.letters.length - 1]}`))
                : (t.items ? 'no sections yet' : 'none yet'));
            // The section filter lists "All sections" and only the letters that have items
            const sel = document.getElementById('inventory-section-filter');
            if (sel) {
                const want = ['', ...t.letters];
                if (this.currentSection && !want.includes(this.currentSection)) this.currentSection = '';
                sel.innerHTML = want.map(v => `<option value="${v}">${v === '' ? 'All sections' : v === 'none' ? this.NO_SECTION : 'Section ' + v}</option>`).join('');
                sel.value = this.currentSection;
            }
            await this.renderStations(issues);
            await this.renderList(d);
        } catch (error) {
            console.error('Error loading inventory:', error);
            const grid = document.getElementById('inventory-grid');
            if (grid) grid.innerHTML = '<p class="inventory-empty">Could not load the inventory.</p>';
        }
    },

    // The items the filter, the section and the search leave (rows #206, #208)
    filtered: function(d) {
        let items = d.items.slice();
        const q = this.searchQuery;
        if (q) items = items.filter(item =>
            String(item.name || '').toLowerCase().includes(q) ||
            (item.category && item.category.toLowerCase().includes(q)) ||
            (item.location && String(item.location).toLowerCase().includes(q)));
        if (this.currentFilter === 'tools') items = items.filter(i => i.category === 'tools');
        else if (this.currentFilter === 'materials') items = items.filter(i => i.category === 'materials');
        else if (this.currentFilter === 'low-stock') items = items.filter(i => inventoryLow(i, d.checkouts));
        else if (this.currentFilter === 'checked-out') {
            const out = new Set(d.active.map(c => c.itemId));
            items = items.filter(i => out.has(i.id));
        }
        if (this.currentSection === 'none') items = items.filter(i => !this.sectionOf(i.location));
        else if (this.currentSection) items = items.filter(i => { const s = this.sectionOf(i.location); return s && s.letter === this.currentSection; });
        return items;
    },

    // Sections in letter order, "No section yet" last; in a section by spot, then name
    groups: function(items) {
        const by = new Map();
        for (const item of items) {
            const s = this.sectionOf(item.location);
            const key = s ? s.letter : '~';
            if (!by.has(key)) by.set(key, []);
            by.get(key).push(item);
        }
        const spotNum = i => { const s = this.sectionOf(i.location); return s && s.spot ? Number(s.spot.slice(1)) : 0; };
        return [...by.keys()].sort().map(key => ({
            letter: key === '~' ? null : key,
            title: key === '~' ? this.NO_SECTION : 'Section ' + key,
            items: by.get(key).sort((a, b) => (key === '~' ? 0 : spotNum(a) - spotNum(b)) || String(a.name).localeCompare(String(b.name)))
        }));
    },

    renderList: async function(d) {
        const grid = document.getElementById('inventory-grid');
        if (!grid) return;
        d = d || await this.load();
        const items = this.filtered(d);
        document.querySelectorAll('#page-inventory .inventory-filter-btn').forEach(btn => {
            const on = btn.dataset.filter === this.currentFilter;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (!items.length) {
            const message = this.searchQuery ? `No items match "${this.searchQuery}"` : (d.items.length ? 'No items here.' : 'No items yet. Add item puts the first one in.');
            grid.innerHTML = `<p class="inventory-empty">${escapeHtml(message)}</p>`;
            return;
        }
        const certCount = id => new Set(d.certs.filter(c => c.toolId === id).map(c => c.studentId)).size;
        grid.innerHTML = this.groups(items).map(g => `
            <section class="inventory-section card" data-section="${g.letter || 'none'}">
                <h3 class="inventory-section__title">${escapeHtml(g.title)} · ${g.items.length} ${g.items.length === 1 ? 'item' : 'items'}</h3>
                <div class="inventory-section__rows">${g.items.map(item => this.rowHtml(item, d, certCount(item.id))).join('')}</div>
            </section>`).join('');
    },

    rowHtml: function(item, d, certified) {
        const out = d.active.filter(c => c.itemId === item.id).length;
        const low = inventoryLow(item, d.checkouts);
        const where = this.whereText(item);
        const meta = [where, this.typeWord(item)].filter(Boolean).join(' · ');
        const chips = [];
        if (out) chips.push(`<span class="badge badge--info inventory-chip">${out} out</span>`);
        if (certified) chips.push(`<span class="badge badge--info inventory-chip">Cert: ${certified} certified</span>`);
        if (low) chips.push(`<span class="badge badge--error inventory-chip">Low: reorder at ${escapeHtml(item.threshold)}</span>`);
        // Today's Consumable mark (Update existing equipment sets it), and a consumable's count in its unit
        if (item.consumable) chips.push('<span class="badge badge--info inventory-chip">Consumable</span>');
        const qty = Number(item.quantity) || 0;
        const count = item.category === 'materials' || item.consumable
            ? (item.unit ? `${qty} ${item.unit}` : String(qty))
            : `${qty - out} of ${qty}`;
        return `<button type="button" class="inventory-row" data-item-id="${Number(item.id)}">
            <span class="inventory-row__main"><span class="inventory-row__name">${escapeHtml(item.name)}</span><span class="inventory-row__where">${escapeHtml(meta)}</span></span>
            <span class="inventory-row__chips">${chips.join('')}</span>
            <span class="inventory-row__count">${escapeHtml(count)}</span>
        </button>`;
    },

    setFilter: function(filter) {
        this.currentFilter = filter;
        return this.renderList();
    },

    // ---- H1 Stations (row #51; row #199's data, read only) ----
    renderStations: async function(issues) {
        const list = document.getElementById('station-issues-list');
        const checks = document.getElementById('inventory-station-checks');
        const sub = document.getElementById('inventory-stations-sub');
        if (!list) return;
        issues = issues || await this.stationIssues();
        const priv = privacyMode.isOn();
        list.innerHTML = issues.length ? issues.map(c => `
            <div class="inventory-station">
                <span><span class="inventory-station__name">${priv ? 'A team' : escapeHtml(c.team.name)} · Period ${escapeHtml(c.period)}</span> <span class="badge badge--error">Needs work</span></span>
                <button type="button" class="btn btn--secondary station-resolve" data-checkout-id="${Number(c.id)}">Mark Resolved</button>
            </div>`).join('') : '<p class="inventory-empty">No station issues today</p>';
        // The last End class check of each team in this period, as recorded (Good / Needs work / Resolved)
        const period = await this.nowPeriod();
        if (sub) sub.textContent = period && period !== 'wildcat' ? `Period ${period} · ${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} today` : `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} today`;
        if (!checks) return;
        if (!period || period === 'wildcat') { checks.innerHTML = ''; return; }
        const cls = await homeView.classFor(period);
        const teams = cls ? await homeView.periodTeams(cls, period) : [];
        if (!teams.length) { checks.innerHTML = ''; return; }
        const rows = await db.stationCheckouts.toArray();
        const words = { good: 'Good', 'needs-work': 'Needs work', resolved: 'Resolved' };
        const fmt = ds => { const dt = parseDateString(ds); return dt ? dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''; };
        checks.innerHTML = `<p class="card__label">Last End class check</p>` + teams.map((team, i) => {
            const last = rows.filter(r => r.teamId === team.id).sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.id - a.id))[0];
            const state = last ? `${words[last.status] || last.status} · ${fmt(last.date)}` : 'Not checked yet';
            return `<div class="inventory-station"><span class="inventory-station__name">${priv ? 'Team ' + (i + 1) : escapeHtml(team.name)}</span><span class="inventory-station__state">${escapeHtml(state)}</span></div>`;
        }).join('');
    },

    resolveStationIssue: async function(checkoutId) {
        try {
            await db.stationCheckouts.update(checkoutId, { status: 'resolved' });
            ui.showToast('Station issue resolved', 'success');
            await this.render();
        } catch (error) {
            console.error('Error resolving station issue:', error);
            ui.showToast('Failed to resolve issue', 'error');
        }
    },

    // ---- H2: one item ----
    openItem: function(id) {
        this.itemId = id;
        this.showView('item');
        return this.renderItem();
    },

    renderItem: async function() {
        const item = this.itemId != null ? await db.inventory.get(this.itemId) : null;
        if (!item || item.deletedAt) return this.showMain();
        const d = await this.load();
        const out = d.active.filter(c => c.itemId === item.id).length;
        const qty = Number(item.quantity) || 0;
        const s = this.sectionOf(item.location);
        const where = s ? ['Section ' + s.letter, s.spot].filter(Boolean).join(' · ') : (String(item.location || '').trim() || this.NO_SECTION);
        document.getElementById('inventory-item-where').textContent = `${where} · ${this.typeWord(item)}${item.consumable ? ' · Consumable' : ''}`;
        document.getElementById('inventory-item-name').textContent = item.name;
        const certified = new Set(d.certs.filter(c => c.toolId === item.id).map(c => c.studentId)).size;
        const parts = item.category === 'materials'
            ? [`${qty}${item.unit ? ' ' + item.unit : ''} on hand`]
            : [`${qty} in the shop`, `${qty - out} on the shelf`, `${out} out`];
        if (this.asksCert(item)) parts.push(`needs the ${item.name} certification (${certified} certified)`);
        if (inventoryLow(item, d.checkouts)) parts.push(`low: reorder at ${item.threshold}`);
        document.getElementById('inventory-item-counts').textContent = parts.join(' · ');
        await modals.loadActiveCheckouts(item.id);
    },

    deleteItem: async function(id) {
        try {
            const item = await db.inventory.get(id);
            if (!item) return;

            await db.inventory.update(id, { deletedAt: new Date().toISOString() });
            driveSync.markDirty(); await logAction('delete', 'inventory', id, `Deleted inventory item ${item.name}`);
            if (this.itemId === id) { this.itemId = null; this.view = 'main'; }
            this.render();

            ui.showUndoToast(`Item "${item.name}" deleted`, async () => {
                await db.inventory.update(id, { deletedAt: null });
                driveSync.markDirty(); await logAction('undo', 'inventory', id, `Undid delete of item ${item.name}`);
                this.render();
            });
        } catch (error) {
            console.error('Error deleting item:', error);
            ui.showToast('Failed to delete item', 'error');
        }
    },

    showCheckoutModal: function(itemId) {
        modals.showCheckoutModal(itemId);
    },

    // ── q12 (i458, B47): Shopping list. Teacher-only and READ-ONLY: it lists every consumable
    // that is low (inventoryLow), grouped by source, then category, with a suggested amount, to
    // copy or print. Opening, copying or printing it writes nothing; it never orders or spends.
    // Consumable = consumable === true, or, where consumable isn't set, category 'materials'.
    // Suggested amount = 2 × reorder-at − available, at least 1, in the item's unit.
    // B21: it is board H3, a view of the Inventory page; the screen calls the no-source group
    // "No source set yet" (the board); Copy keeps today's text, "Source not listed" included.
    NO_SOURCE: 'Source not listed',
    NO_SOURCE_SCREEN: 'No source set yet',
    _shoppingText: '',
    _shoppingCount: 0,

    isConsumable: function(item) {
        if (item.consumable === true) return true;
        if (item.consumable === undefined || item.consumable === null) return item.category === 'materials';
        return false;
    },

    suggestedAmount: function(reorderAt, available) {
        const n = Math.max(1, 2 * reorderAt - available);
        return Math.round(n * 100) / 100;
    },

    // → { hasReorderAt, count, groups: [{ source, categories: [{ category, label, items: [...] }] }] }
    shoppingListData: async function() {
        const items = excludeDeleted(await db.inventory.toArray()).filter(i => this.isConsumable(i));
        const checkouts = await db.checkouts.toArray();
        const hasReorderAt = items.some(i => Number(i.threshold) > 0);
        const low = items.filter(i => inventoryLow(i, checkouts)).map(i => {
            const reorderAt = Number(i.threshold);
            const available = inventoryAvailable(i, checkouts);
            return {
                id: i.id, name: String(i.name || ''), unit: i.unit ? String(i.unit).trim() : '',
                location: i.location ? String(i.location).trim() : '',
                source: i.source && String(i.source).trim() ? String(i.source).trim() : '',
                category: String(i.category || 'other'),
                available, reorderAt, suggested: this.suggestedAmount(reorderAt, available)
            };
        });
        const az = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
        const sources = [...new Set(low.map(l => l.source))].sort((a, b) => (a === '') - (b === '') || az(a, b));
        const groups = sources.map(source => {
            const mine = low.filter(l => l.source === source);
            const cats = [...new Set(mine.map(l => l.category))].sort(az);
            return {
                source: source || this.NO_SOURCE,
                noSource: !source,
                categories: cats.map(category => ({
                    category,
                    label: category.charAt(0).toUpperCase() + category.slice(1),
                    items: mine.filter(l => l.category === category).sort((a, b) => az(a.name, b.name))
                }))
            };
        });
        return { hasReorderAt, count: low.length, groups };
    },

    // The plain text Copy puts on the clipboard: one heading per source, one line per item
    shoppingListText: function(data) {
        const withUnit = (n, unit) => (unit ? `${n} ${unit}` : String(n));
        const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const lines = [
            `Shopping list (draft), ${today}`,
            'Consumables at or below their reorder-at number. Suggested amount = 2 x reorder-at - available, at least 1. ShopFlow never orders anything.'
        ];
        for (const g of data.groups) {
            lines.push('', g.source);
            for (const c of g.categories) {
                for (const l of c.items) {
                    const parts = [`available ${withUnit(l.available, l.unit)}`, `reorder-at ${l.reorderAt}`];
                    if (l.location) parts.push(l.location);
                    lines.push(`- ${l.name}: Suggested: ${withUnit(l.suggested, l.unit)} (${parts.join(', ')})`);
                }
            }
        }
        return lines.join('\n');
    },

    showShoppingList: async function() {
        this.showView('shopping');
        return this.renderShopping();
    },

    renderShopping: async function() {
        const body = document.getElementById('shopping-list-body');
        const copyBtn = document.getElementById('shopping-list-copy');
        const printBtn = document.getElementById('shopping-list-print');
        try {
            const data = await this.shoppingListData();
            const withUnit = (n, unit) => escapeHtml(unit ? `${n} ${unit}` : String(n));
            this._shoppingCount = data.count;
            this._shoppingText = data.count ? this.shoppingListText(data) : '';
            if (!data.count) {
                body.innerHTML = `<p class="shopping-list__empty">${escapeHtml(data.hasReorderAt
                    ? 'Nothing is low. Items show here when they reach their reorder-at number.'
                    : 'No consumable has a reorder-at number yet. Set them in the item or with Update existing equipment.')}</p>`;
            } else {
                body.innerHTML = data.groups.map(g => {
                    const rows = [].concat(...g.categories.map(c => c.items));
                    return `
                    <section class="shopping-list__group card">
                        <h3 class="shopping-list__source">${escapeHtml(g.noSource ? this.NO_SOURCE_SCREEN : g.source)} · ${rows.length} ${rows.length === 1 ? 'item' : 'items'}</h3>
                        ${rows.map(l => `<div class="shopping-list__item">
                            <span class="shopping-list__main"><span class="shopping-list__name">${escapeHtml(l.name)}</span><span class="shopping-list__have">have ${withUnit(l.available, l.unit)} · reorder at ${escapeHtml(l.reorderAt)}${l.location ? ' · ' + escapeHtml(l.location) : ''}</span></span>
                            <span class="shopping-list__buy">Buy ${withUnit(l.suggested, l.unit)}</span>
                        </div>`).join('')}
                    </section>`;
                }).join('');
            }
            copyBtn.disabled = !data.count;
            printBtn.disabled = !data.count;
        } catch (error) {
            console.error('Shopping list failed:', error);
            ui.showToast('Could not build the shopping list: ' + (error && error.message ? error.message : error), 'error');
        }
    },

    hideShoppingList: function() {
        return this.showMain();
    },

    copyShoppingList: async function() {
        if (!this._shoppingCount) return;
        const n = this._shoppingCount;
        try {
            await navigator.clipboard.writeText(this._shoppingText);
            ui.showToast(`Copied ${n} ${n === 1 ? 'item' : 'items'}`, 'success');
        } catch (e) {
            ui.showToast('Could not copy. Select the list and copy it by hand.', 'error');
        }
    },

    // Prints only the list: css/pages.css hides the rest while the list is open (no class set
    // around print(), which iPadOS Safari doesn't wait for)
    printShoppingList: function() {
        if (!this._shoppingCount) return;
        window.print();
    },
};



// ----------------------------------------
// CALENDAR PAGE
// ----------------------------------------
pages.calendar = {
    currentMonth: new Date().getMonth(),
    currentYear: new Date().getFullYear(),
    
    render: async function() {
        await this.renderCalendar();
    },
    
    previousMonth: function() {
        this.currentMonth--;
        if (this.currentMonth < 0) {
            this.currentMonth = 11;
            this.currentYear--;
        }
        this.renderCalendar();
    },
    
    nextMonth: function() {
        this.currentMonth++;
        if (this.currentMonth > 11) {
            this.currentMonth = 0;
            this.currentYear++;
        }
        this.renderCalendar();
    },
    
    goToToday: function() {
        const today = new Date();
        this.currentMonth = today.getMonth();
        this.currentYear = today.getFullYear();
        this.renderCalendar();
    },
    
    navigateToActivity: function(activityId) {
        state.selectedActivity = activityId;
        router.navigate('activity-detail');
    },

    renderCalendar: async function() {
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        
        // Update month/year display
        document.getElementById('calendar-month-year').textContent = `${monthNames[this.currentMonth]} ${this.currentYear}`;
        
        // Get first day of month and number of days
        const firstDay = new Date(this.currentYear, this.currentMonth, 1);
        const lastDay = new Date(this.currentYear, this.currentMonth + 1, 0);
        const daysInMonth = lastDay.getDate();
        const startingDayOfWeek = firstDay.getDay(); // 0 = Sunday
        
        // Load activities, checkpoints, events, and non-instructional days
        const activities = await db.activities.toArray();
        const checkpoints = await db.checkpoints.toArray();
        const events = await db.events.toArray();
        const allClasses = await db.classes.toArray();
        const classColorMap = {};
        allClasses.forEach(cls => classColorMap[cls.id] = courseShade(cls));
        const nonInstructionalDays = await getActiveNonInstructionalDays();
        
        // Load school year
        const schoolYearSettings = await db.settings.get('school-year');
        const schoolYear = schoolYearSettings?.value || null;

        // Build calendar grid
        const container = document.getElementById('calendar-grid');
        let html = '<table style="width: 100%; border-collapse: collapse;"><thead><tr>';
        
        // Day headers
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        dayNames.forEach(day => {
            html += `<th style="padding: var(--space-sm); border: 1px solid var(--color-border); background-color: var(--color-background-tertiary); text-align: center;">${day}</th>`;
        });
        html += '</tr></thead><tbody><tr>';
        
        // Empty cells before first day
        for (let i = 0; i < startingDayOfWeek; i++) {
            html += '<td style="border: 1px solid var(--color-border); background-color: var(--color-background-secondary);"></td>';
        }
        
        // Calendar days
        for (let day = 1; day <= daysInMonth; day++) {
            const dateString = `${this.currentYear}-${String(this.currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isToday = dateString === getTodayString();
            
            // Find events for this day
            const dayActivities = activities.filter(a => a.startDate === dateString || a.endDate === dateString);
            const dayCheckpoints = checkpoints.filter(cp => cp.suggestedDate === dateString);
            const dayEvents = events.filter(e => e.date === dateString);

            // Check if this day is non-instructional
            // s730: the one range check (start-end; an older row's date too), every row that day
            const dayNonInstructional = nonInstructionalDays.filter(ni => nonInstructionalDayOn(dateString, [ni]));
            
            // Cell styling
            let cellStyle = 'border: 1px solid var(--color-border); padding: var(--space-xs); vertical-align: top; min-height: 100px; width: 14%;';

            // Check if weekend
            const dayOfWeek = new Date(this.currentYear, this.currentMonth, day).getDay();
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

            // Check if outside school year
            const isOutsideSchoolYear = schoolYear && (dateString < schoolYear.start || dateString > schoolYear.end);

            // Only gray out actual no-school days, not delays or early dismissals
            const isNoSchool = dayNonInstructional.some(ni => 
                ['holiday', 'break', 'no-school'].includes(ni.type)
            );

            if (isNoSchool || isWeekend || isOutsideSchoolYear) {
                cellStyle += ' background-color: var(--surface-2); opacity: 0.7;';
            } else if (isToday) {
                cellStyle += ' background-color: var(--color-primary-light); border: 2px solid var(--color-primary);';
            }
            
            html += `<td style="${cellStyle}">`;
            html += `<div style="font-weight: ${isToday ? 'bold' : 'normal'}; margin-bottom: var(--space-xs);">${day}</div>`;
            
            // Add non-instructional day labels
            dayNonInstructional.forEach(ni => {
                const typeColors = {
                    'holiday': 'var(--ok)',
                    'break': 'var(--accent-text)',
                    'no-school': 'var(--ink-3)',
                    'delay-2hr': 'var(--warn)',
                    'delay-3hr': 'var(--warn)',
                    'early-dismissal': 'var(--warn)'
                };
                const color = typeColors[ni.type] || 'var(--ink-3)';
                
                html += `<div style="background-color: var(--surface-2); border-left: 3px solid ${color}; color: var(--ink); padding: 2px 4px; margin-bottom: 2px; font-size: var(--type-label-size); border-radius: var(--radius-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600;">${escapeHtml(ni.name)}</div>`;
            });

            // Add activities
            dayActivities.forEach(activity => {
                const isStart = activity.startDate === dateString;
                const isEnd = activity.endDate === dateString;
                const label = isStart ? '▸' : (isEnd ? '◂' : '');
                const color = classColorMap[activity.classId] || 'var(--ink-3)';
                
                html += `<div style="background-color: var(--surface-2); border-left: 3px solid ${color}; color: var(--ink); padding: 2px 4px; margin-bottom: 2px; font-size: var(--type-label-size); border-radius: var(--radius-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer;" title="${escapeHtml(activity.name)}" onclick="pages.calendar.navigateToActivity(${activity.id});">${label} ${activity.name.substring(0, 15)}...</div>`;
            });
            
            // Add checkpoints (color-coded by their activity's Engineering Year)
            for (const cp of dayCheckpoints) {
                const activity = activities.find(a => a.id === cp.activityId);
                if (activity) {
                    const color = classColorMap[activity.classId] || 'var(--ink-3)';
                    
                    // Abbreviate activity name inline
                    let activityAbbrev = activity.name.substring(0, 8);
                    const match = activity.name.match(/^(Activity|Project|Problem)\s+(\d+)\.(\d+)\.(\d+)/i);
                    if (match) {
                        const typeCode = match[1].toLowerCase() === 'project' ? 'PJ' : 
                                        match[1].toLowerCase() === 'problem' ? 'PB' : 'A';
                        activityAbbrev = typeCode + match[2] + match[3] + match[4];
                    }
                    
                    html += `<div style="background-color: var(--surface-2); border-left: 3px solid ${color}; color: var(--ink); padding: 2px 4px; margin-bottom: 2px; font-size: var(--type-label-size); border-radius: var(--radius-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer;" title="${activity.name} - ${escapeHtml(cp.title)}" onclick="pages.calendar.navigateToActivity(${cp.activityId});">${icon('pin')}${activityAbbrev} CP${cp.number}</div>`;
                }
            }
            
            // Add events
            dayEvents.forEach(event => {
                const categoryColors = {
                    'field-trip': 'var(--accent-text)',
                    'assembly': 'var(--warn)',
                    'testing': 'var(--warn)',
                    'no-school': 'var(--ink-3)',
                    'holiday': 'var(--ok)',
                    'general': 'var(--warn)',
                    'other': 'var(--ink)'
                };
                const color = categoryColors[event.category] || 'var(--warn)';
                
                html += `<div style="background-color: var(--surface-2); border-left: 3px solid ${color}; color: var(--ink); padding: 2px 4px; margin-bottom: 2px; font-size: var(--type-label-size); border-radius: var(--radius-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer;" title="${escapeHtml(event.title)}" onclick="modals.showEditEvent(${event.id})">${icon('calendar')}${event.title.substring(0, 12)}...</div>`;
            });

            html += '</td>';
            
            // New row on Sunday
            if ((startingDayOfWeek + day) % 7 === 0 && day !== daysInMonth) {
                html += '</tr><tr>';
            }
        }
        
        // Empty cells after last day
        const remainingCells = 7 - ((startingDayOfWeek + daysInMonth) % 7);
        if (remainingCells < 7) {
            for (let i = 0; i < remainingCells; i++) {
                html += '<td style="border: 1px solid var(--color-border); background-color: var(--color-background-secondary);"></td>';
            }
        }
        
        html += '</tr></tbody></table>';
        container.innerHTML = html;
    }
};

// ----------------------------------------
// TASKS PAGE
// ----------------------------------------
pages.tasks = {
    currentFilter: 'all',
    
    render: async function() {
        // Hook up the Add Task button
        const addBtn = document.getElementById('add-task-btn');
        if (addBtn && !addBtn.dataset.listenerAttached) {
            addBtn.onclick = () => modals.showAddTask();
            addBtn.dataset.listenerAttached = 'true';
        }
        
        // Hook up filter buttons
        document.querySelectorAll('.tasks-filters button').forEach(btn => {
            btn.onclick = () => this.setFilter(btn.dataset.filter);
        });
        
        // Load and render tasks
        await this.loadTasks();
    },
    
    setFilter: function(filter) {
        this.currentFilter = filter;
        
        // Update active button
        document.querySelectorAll('.tasks-filters button').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === filter);
        });
        
        this.loadTasks();
    },
    
    loadTasks: async function() {
        const container = document.querySelector('.tasks-list');
        
        try {
            let tasks = await db.tasks.toArray();
            
            // Apply filter
            const now = new Date();
            const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const todayEnd = new Date(todayStart);
            todayEnd.setDate(todayEnd.getDate() + 1);
            
            if (this.currentFilter === 'today') {
                tasks = tasks.filter(t => {
                    if (!t.dueDate || t.completed) return false;
                    const dueDate = parseDateString(t.dueDate);   // s730: 'YYYY-MM-DD' is local, not UTC
                    return dueDate >= todayStart && dueDate < todayEnd;
                });
            } else if (this.currentFilter === 'overdue') {
                tasks = tasks.filter(t => {
                    if (!t.dueDate || t.completed) return false;
                    return dueMoment(t.dueDate) < now;   // s730: a date-only due date lasts the whole day
                });
            } else if (this.currentFilter === 'completed') {
                tasks = tasks.filter(t => t.completed);
            } else {
                // 'all' - show all tasks
            }
            
            // Sort by due date (soonest first), completed tasks last
            tasks.sort((a, b) => {
                // Completed tasks go to the bottom
                if (a.completed && !b.completed) return 1;
                if (!a.completed && b.completed) return -1;
                
                // Then sort by due date
                if (!a.dueDate) return 1;
                if (!b.dueDate) return -1;
                return parseDateString(a.dueDate) - parseDateString(b.dueDate);
            });
            
            // Render tasks
            if (tasks.length === 0) {
                container.innerHTML = `<p style="text-align: center; color: var(--color-text-tertiary); padding: var(--space-2xl);">No ${this.currentFilter === 'all' ? '' : escapeHtml(this.currentFilter) + ' '}tasks found.</p>`;
                return;
            }
            
            container.innerHTML = '';
            tasks.forEach(task => {
                const card = this.createTaskCard(task);
                container.appendChild(card);
            });
            
        } catch (error) {
            console.error('Error loading tasks:', error);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load tasks</p>';
        }
    },
    
    createTaskCard: function(task) {
        const refreshAll = () => {
            pages.tasks.loadTasks();
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTasks();
            }
        };

        return renderTaskCard(task, {
            compact: false,
            showDelete: true,
            onComplete: (id) => this.toggleComplete(id),
            onDelete: (id) => this.deleteTask(id),
            refreshAll: refreshAll
        });
    },
    
    toggleComplete: async function(taskId) {
        try {
            const task = await db.tasks.get(taskId);
            
            await db.tasks.update(taskId, {
                completed: !task.completed,
                status: !task.completed ? 'completed' : 'pending',
                completedAt: !task.completed ? new Date().toISOString() : null,
                updatedAt: new Date().toISOString()
            });
            
            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            ui.showToast(task.completed ? 'Task reopened' : 'Task completed!', 'success');
            this.loadTasks();
            
            // Also refresh dashboard if it's visible
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTasks();
            }
        } catch (error) {
            console.error('Error toggling task:', error);
            ui.showToast('Failed to update task', 'error');
        }
    },
    
    deleteTask: async function(taskId) {
        if (!confirm('Are you sure you want to delete this task?')) {
            return;
        }
        
        try {
            // If it's an auto-task, remember its key so it doesn't regenerate
            // 3-16: the dismissal and the delete happen together, or not at all
            await saveTogether(['tasks', 'settings'], async () => {
            const task = await db.tasks.get(taskId);
            if (task && task.type === 'auto' && task.autoKey) {
                const dismissedSetting = await db.settings.get('dismissed-auto-tasks');
                const dismissed = dismissedSetting ? dismissedSetting.value : [];
                dismissed.push(task.autoKey);
                await db.settings.put({ key: 'dismissed-auto-tasks', value: dismissed });
            }
            await db.tasks.delete(taskId);
            });
            ui.showToast('Task deleted', 'success');
            this.loadTasks();
            
            // Also refresh dashboard if it's visible
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTasks();
            }
        } catch (error) {
            console.error('Error deleting task:', error);
            ui.showToast('Failed to delete task', 'error');
        }
    },

    snoozeTask: async function(taskId, newDate) {
        try {
            await db.tasks.update(taskId, {
                dueDate: newDate,
                status: 'snoozed',
                snoozedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            });
            logAction('task-snooze', 'task', taskId, `Snoozed to ${newDate}`);
            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            ui.showToast(`Task snoozed to ${(parseDateString(newDate) || new Date(newDate)).toLocaleDateString()}`, 'info');

            // Refresh whichever surface is visible
            this.loadTasks();
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTasks();
            }
        } catch (error) {
            console.error('Error snoozing task:', error);
            ui.showToast('Failed to snooze task', 'error');
        }
    },

    showSnoozeUI: function(taskId, rowElement) {
        // Close any existing snooze UI first
        const existing = document.querySelector('.snooze-ui');
        if (existing) existing.remove();

        // Calculate tomorrow's date for default and min (s730: on her calendar; toISOString() was UTC,
        // so after 7 PM "Tomorrow" snoozed to the day after)
        const todayStr = getTodayString();
        const tomorrowStr = addDaysToDateString(todayStr, 1);

        // Calculate next Monday
        const dayOfWeek = parseDateString(todayStr).getDay();
        const daysUntilMonday = dayOfWeek === 0 ? 1 : (8 - dayOfWeek);
        const nextMondayStr = addDaysToDateString(todayStr, daysUntilMonday);

        const snoozeDiv = document.createElement('div');
        snoozeDiv.className = 'snooze-ui';
        snoozeDiv.innerHTML = `
            <input type="date" value="${tomorrowStr}" min="${tomorrowStr}" style="flex: 1;">
            <button style="background: var(--color-info); color: var(--accent-ink);" onclick="pages.tasks.snoozeTask(${taskId}, this.parentElement.querySelector('input').value); this.parentElement.remove();">Snooze</button>
            <button style="background: var(--color-background-tertiary); color: var(--color-text-primary);" onclick="this.parentElement.remove();">Cancel</button>
            <button style="background: var(--color-background-tertiary); color: var(--color-text-primary); font-size: var(--font-size-body-small);" onclick="this.parentElement.querySelector('input').value='${tomorrowStr}'; pages.tasks.snoozeTask(${taskId}, '${tomorrowStr}'); this.parentElement.remove();">Tomorrow</button>
            <button style="background: var(--color-background-tertiary); color: var(--color-text-primary); font-size: var(--font-size-body-small);" onclick="pages.tasks.snoozeTask(${taskId}, '${nextMondayStr}'); this.parentElement.remove();">Mon</button>
        `;

        // Insert after the row element
        rowElement.parentNode.insertBefore(snoozeDiv, rowElement.nextSibling);
    }
};
                      
// ----------------------------------------
// PROGRESS PAGE
// ----------------------------------------
pages.progress = {
    selectedClassId: null,

    render: async function() {
        // Load active classes and build filter buttons dynamically
        const classes = (await db.classes.toArray()).filter(c => c.status !== 'archived');
        const container = document.getElementById('progress-class-filters');

        if (classes.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary);">No classes found. Add classes in Settings.</p>';
            return;
        }

        container.innerHTML = '';
        classes.forEach((cls, index) => {
            const btn = document.createElement('button');
            btn.className = 'btn btn--secondary progress-year-btn' + (index === 0 ? ' active' : '');
            btn.dataset.classId = cls.id;
            btn.textContent = cls.name;
            btn.style.cssText = index === 0 ? `border-color: ${courseShade(cls)}; color: ${courseShade(cls)};` : '';
            btn.onclick = () => this.selectClass(cls);
            container.appendChild(btn);
        });

        // Auto-select first class
        if (classes.length > 0) {
            await this.selectClass(classes[0]);
        }
    },

    selectClass: async function(cls) {
        this.selectedClassId = cls.id;

        // Update active button styles
        document.querySelectorAll('.progress-year-btn').forEach(btn => {
            const isActive = parseInt(btn.dataset.classId) === cls.id;
            btn.classList.toggle('active', isActive);
            btn.style.cssText = isActive ? `border-color: ${courseShade(cls)}; color: ${courseShade(cls)};` : '';
        });

        await this.renderChart(cls);
    },

    renderChart: async function(cls) {
        const container = document.getElementById('progress-chart');

        try {
            // Load all students in this class
            const allStudents = excludeDeleted(await db.students.toArray());
            const students = allStudents
                .filter(s => s.classId === cls.id && (s.status || 'active') === 'active')
                .sort(sortByStudentName);

            // Load all activities for this class
            const allActivities = await db.activities.toArray();
            const classActivities = allActivities.filter(a => a.classId === cls.id);

            // Filter to only started activities
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const activities = classActivities.filter(a => {
                const startParts = a.startDate.split('-');
                const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                return startDate <= today;
            });

            // Sort by most recent first
            activities.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));

            // Load all checkpoints and completions
            const allCheckpoints = await db.checkpoints.toArray();
            const allCompletions = await db.checkpointCompletions.toArray();

            if (students.length === 0 || activities.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); padding: var(--space-2xl); text-align: center;">No data to display. Add students and activities to see progress.</p>';
                return;
            }

            // Build the chart
            let html = '<table style="width: 100%; border-collapse: collapse; min-width: 600px;"><thead><tr>';
            html += '<th style="padding: var(--space-sm); border: 1px solid var(--color-border); background-color: var(--color-background-tertiary); text-align: left; position: sticky; left: 0; z-index: 2;">Student</th>';

            activities.forEach(activity => {
                const abbreviated = this.abbreviateActivityName(activity.name);
                html += `<th style="padding: var(--space-sm); border: 1px solid var(--color-border); background-color: var(--color-background-tertiary); text-align: center; min-width: 100px;" title="${escapeHtml(activity.name)}">${escapeHtml(abbreviated)}</th>`;
            });
            html += '</tr></thead><tbody>';

            students.forEach(student => {
                html += '<tr>';
                html += `<td style="padding: var(--space-sm); border: 1px solid var(--color-border); font-weight: 500; position: sticky; left: 0; background-color: var(--color-background); z-index: 1;">${escapeHtml(displayName(student))}</td>`;

                activities.forEach(activity => {
                    const activityCheckpoints = allCheckpoints.filter(cp => cp.activityId === activity.id);

                    if (activityCheckpoints.length === 0) {
                        html += '<td style="padding: var(--space-sm); border: 1px solid var(--color-border); text-align: center; color: var(--color-text-tertiary);">—</td>';
                        return;
                    }

                    const completedCheckpoints = activityCheckpoints.filter(cp => {
                        return allCompletions.some(comp =>
                            comp.checkpointId === cp.id &&
                            comp.studentId === student.id &&
                            comp.completed
                        );
                    });

                    const isComplete = completedCheckpoints.length === activityCheckpoints.length;

                    if (isComplete) {
                        const completionDates = completedCheckpoints.map(cp => {
                            const comp = allCompletions.find(c =>
                                c.checkpointId === cp.id &&
                                c.studentId === student.id &&
                                c.completed
                            );
                            return comp ? new Date(comp.completedAt) : null;
                        }).filter(d => d);

                        const latestDate = completionDates.length > 0
                            ? new Date(Math.max(...completionDates))
                            : null;

                        const formattedDate = latestDate
                            ? latestDate.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
                            : '';

                        html += `<td style="padding: var(--space-sm); border: 1px solid var(--color-border); text-align: center; color: var(--color-success);">${icon('check')}<br><small>${formattedDate}</small></td>`;
                    } else {
                        const ratio = `${completedCheckpoints.length}/${activityCheckpoints.length}`;
                        html += `<td style="padding: var(--space-sm); border: 1px solid var(--color-border); text-align: center; color: var(--color-error);">${icon('x')}<br><small>${ratio}</small></td>`;
                    }
                });

                html += '</tr>';
            });

            html += '</tbody></table>';
            container.innerHTML = html;

        } catch (error) {
            console.error('Error rendering progress chart:', error);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load progress data.</p>';
        }
    },

    abbreviateActivityName: function(name) {
        const match = name.match(/^(Activity|Project|Problem)\s+(\d+)\.(\d+)\.(\d+)/i);

        if (match) {
            const typeCode = match[1].toLowerCase() === 'project' ? 'PJ' :
                            match[1].toLowerCase() === 'problem' ? 'PB' : 'A';
            const nums = match[2] + match[3] + match[4];
            return typeCode + nums;
        }

        return name.substring(0, 10);
    }
};
