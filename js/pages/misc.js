// ----------------------------------------
// INVENTORY PAGE
// ----------------------------------------
pages.inventory = {
    currentFilter: 'all',
    searchQuery: '',
    
    render: async function() {
        const grid = document.getElementById('inventory-grid');
        grid.innerHTML = '';
        
        // Set up search listener (only once)
        const searchInput = document.getElementById('inventory-search');
        if (searchInput && !searchInput.dataset.listenerAttached) {
            searchInput.addEventListener('input', (e) => {
                this.searchQuery = e.target.value.toLowerCase().trim();
                this.render();
            });
            searchInput.dataset.listenerAttached = 'true';
        }
        
        try {
            let items = excludeDeleted(await db.inventory.toArray());
            // q12 (i458): every checkout, for the shared low rule (inventoryLow counts only unreturned ones)
            const everyCheckout = await db.checkouts.toArray();
            
            // Apply search filter
            if (this.searchQuery) {
                items = items.filter(item => 
                    item.name.toLowerCase().includes(this.searchQuery) ||
                    (item.category && item.category.toLowerCase().includes(this.searchQuery)) ||
                    (item.location && item.location.toLowerCase().includes(this.searchQuery))
                );
            }
            
            // Apply category filter
            if (this.currentFilter === 'tools') {
                items = items.filter(i => i.category === 'tools');
            } else if (this.currentFilter === 'materials') {
                items = items.filter(i => i.category === 'materials');
            } else if (this.currentFilter === 'low-stock') {
                // q12 (i458): the one rule for "low" (reorder-at above 0; checked-out items count as gone)
                items = items.filter(i => inventoryLow(i, everyCheckout));
            } else if (this.currentFilter === 'checked-out') {
                // Get all checkouts and filter for null returnedAt
                const allCheckouts = await db.checkouts.toArray();
                const activeCheckouts = allCheckouts.filter(c => !c.returnedAt);
                const checkedOutItemIds = [...new Set(activeCheckouts.map(c => c.itemId))];
                items = items.filter(i => checkedOutItemIds.includes(i.id));
            }
            
            if (items.length === 0) {
                const message = this.searchQuery 
                    ? `No items found matching "${this.searchQuery}"`
                    : 'No items found. Click "+ Add Item" to get started.';
                grid.innerHTML = `<p style="grid-column: 1/-1; text-align: center; color: var(--color-text-tertiary); padding: var(--space-2xl);">${escapeHtml(message)}</p>`;
                return;
            }
            
            // Sort alphabetically
            items.sort((a, b) => a.name.localeCompare(b.name));
            
            // Get active checkouts for all items
            const allCheckoutsTemp = await db.checkouts.toArray();
            const allCheckouts = allCheckoutsTemp.filter(c => !c.returnedAt);
            
            // Render item cards
            for (const item of items) {
                const card = await this.createItemCard(item, allCheckouts);
                grid.appendChild(card);
            }
            
            // Update filter button states
            document.querySelectorAll('.inventory-filter-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.filter === this.currentFilter);
            });
            
        } catch (error) {
            console.error('Error loading inventory:', error);
            grid.innerHTML = '<p style="color: var(--color-error);">Failed to load inventory.</p>';
        }
    },
    
    setFilter: function(filter) {
        this.currentFilter = filter;
        this.render();
    },

    // ── q12 (i458, B47): Shopping list. Teacher-only and READ-ONLY: it lists every consumable
    // that is low (inventoryLow), grouped by source, then category, with a suggested amount, to
    // copy or print. Opening, copying or printing it writes nothing; it never orders or spends.
    // Consumable = consumable === true, or, where consumable isn't set, category 'materials'.
    // Suggested amount = 2 × reorder-at − available, at least 1, in the item's unit.
    NO_SOURCE: 'Source not listed',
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
                body.innerHTML = `
                    <p class="shopping-list__note">${escapeHtml(`${data.count} ${data.count === 1 ? 'consumable is' : 'consumables are'} at or below the reorder-at number. Suggested amount = 2 × reorder-at − available, at least 1. A draft to copy or print: ShopFlow never orders anything.`)}</p>
                    ${data.groups.map(g => `
                    <section class="shopping-list__group">
                        <h4 class="shopping-list__source">${escapeHtml(g.source)}</h4>
                        ${g.categories.map(c => `
                        <div class="shopping-list__category">
                            <h5 class="shopping-list__category-name">${escapeHtml(c.label)}</h5>
                            <table class="shopping-list__table">
                                <thead><tr><th>Item</th><th>Available</th><th>Reorder at</th><th>Suggested amount</th><th>Location</th></tr></thead>
                                <tbody>${c.items.map(l => `<tr class="shopping-list__item"><td>${escapeHtml(l.name)}</td><td>${withUnit(l.available, l.unit)}</td><td>${escapeHtml(l.reorderAt)}</td><td>${withUnit(l.suggested, l.unit)}</td><td>${escapeHtml(l.location)}</td></tr>`).join('')}</tbody>
                            </table>
                        </div>`).join('')}
                    </section>`).join('')}`;
            }
            copyBtn.disabled = !data.count;
            printBtn.disabled = !data.count;
            ui.showModal('modal-shopping-list');
        } catch (error) {
            console.error('Shopping list failed:', error);
            ui.showToast('Could not build the shopping list: ' + (error && error.message ? error.message : error), 'error');
        }
    },

    hideShoppingList: function() {
        ui.hideModal('modal-shopping-list');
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
    
    createItemCard: async function(item, allCheckouts) {
        const card = document.createElement('div');
        card.className = 'card';
        
        const isLowStock = inventoryLow(item, allCheckouts);   // q12 (i458): the one rule for "low"
        const activeCheckouts = allCheckouts.filter(c => c.itemId === item.id);
        const checkedOutQty = activeCheckouts.length;
        const available = item.quantity - checkedOutQty;
        
        // Category icon
        const categoryIcons = {
            tools: icon('wrench'),
            materials: icon('box'),
            electronics: icon('bolt'),
            safety: icon('shield'),
            other: icon('clipboard')
        };
        const itemIcon = categoryIcons[item.category] || icon('clipboard');
        
        card.innerHTML = `
            <div class="card__header">
                <div style="display: flex; align-items: center; gap: var(--space-sm);">
                    <span style="font-size: var(--type-big-number-size);">${itemIcon}</span>
                    <h3 class="card__title">${escapeHtml(item.name)}</h3>
                </div>
                ${isLowStock ? '<span class="badge badge--error">Low Stock</span>' : ''}
            </div>
            <div class="card__body">
                <p><strong>Category:</strong> ${escapeHtml(item.category).charAt(0).toUpperCase() + escapeHtml(item.category).slice(1)}</p>
                <p><strong>Total Quantity:</strong> ${escapeHtml(item.quantity)}${item.unit ? ' ' + escapeHtml(item.unit) : ''}${item.consumable ? ' <span class="badge badge--info">Consumable</span>' : ''}</p>
                <p><strong>Available:</strong> ${escapeHtml(available)} ${checkedOutQty > 0 ? `(${escapeHtml(checkedOutQty)} checked out)` : ''}</p>
                ${escapeHtml(item.location) ? `<p><strong>Location:</strong> ${escapeHtml(item.location)}</p>` : ''}
                ${isLowStock ? `<p style="color: var(--color-error); margin-top: var(--space-sm);">${icon('alert')}Below threshold of ${escapeHtml(item.threshold)}</p>` : ''}
            </div>
            <div class="card__footer">
                <button class="btn btn--primary" onclick="pages.inventory.showCheckoutModal(${item.id})">Check Out</button>
                <button class="btn btn--secondary" onclick="modals.showEditInventoryItem(${item.id})">Edit</button>
                <button class="btn btn--danger" onclick="pages.inventory.deleteItem(${item.id})">Delete</button>
            </div>
        `;
        
        return card;
    },
    
    showCheckoutModal: function(itemId) {
        modals.showCheckoutModal(itemId);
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
