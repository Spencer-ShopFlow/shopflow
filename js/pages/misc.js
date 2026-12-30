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
        // B24 fix v2: the file input's change listener is bound in Settings' initShell (once; it is idempotent),
        // so bind it here first: a fresh session can update from a file before Settings is ever drawn.
        on('inventory-import-btn', () => { pages.settings.initShell(); const f = document.getElementById('update-equipment-file'); if (f) f.click(); });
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
            // s620 (i233): an item that is checked out can't be deleted
            const out = await pages.settings.openCheckouts(id);
            if (out > 0) {
                ui.showToast(`"${item.name}" is checked out (${out}). Check it back in first, then delete it.`, 'error', 8000);
                return;
            }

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
// Beta B22 (i598): the Calendar and Tasks pages moved to js/pages/calendar.js and js/pages/tasks.js.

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

    // Beta B15 (i619): the course page's Overview draws the same chart into its own box (opts.container);
    // with one period chosen there, opts.studentIds keeps that period's rows (the cells are unchanged).
    renderChart: async function(cls, opts) {
        const container = (opts && opts.container) || document.getElementById('progress-chart');
        const only = opts && opts.studentIds ? new Set(opts.studentIds.map(String)) : null;

        try {
            // Load all students in this class
            const allStudents = excludeDeleted(await db.students.toArray());
            const students = allStudents
                .filter(s => s.classId === cls.id && (s.status || 'active') === 'active' && (!only || only.has(String(s.id))))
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
                html += `<td style="padding: var(--space-sm); border: 1px solid var(--color-border); font-weight: 500; position: sticky; left: 0; background-color: var(--color-background); z-index: 1;">${escapeHtml(opts && opts.nameOf ? opts.nameOf(student) : displayName(student))}</td>`;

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
