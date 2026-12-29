// ============================================
// Beta B32 (item i607): three papers she prints, teacher-side, with the browser's own print. Nothing is
// stored, sent, saved as a file or uploaded; opening or printing a paper makes no request.
//   i456 Tomorrow's prep list (A.2.5, q34): one merged list of every tool and material the chosen school
//        day's classes need. META (Dec 17): guides have no per-guide-day materials table, so each line
//        comes from each active assignment's requiredTools and requiredMaterials ({ name, quantity }),
//        not split by day, and says "for this assignment". The total is the quantity times the class's
//        enrolled count ("per student"), its team count ("per team"), or once ("per class", or a bare
//        number). A material's total adds every period; a tool's total is the largest single period's
//        need, "most in one period (P<n>)" (B32 fix 1, META Dec 22). Each line: the item, the total and
//        which periods, the Inventory location, the on-hand count and the low mark by the Shopping list's
//        one rule (inventoryLow, js/features/autoTasks.js), and for a tool also when on-hand is under its total.
//        Until E4's room count is loaded (s197), the on-hand count reads "Room count not loaded yet".
//        No student names, no checkpoint lines, no tool-demand line (the weekly kit, B84).
//   i457 The sub packet (A.2.6, A.6.1, A.6.5, q07): a cover page (the date, that day's bell schedule,
//        each period's course), then per class period its step-packet pages for the guide day the class
//        will reach (stepPacket, i455's own build and html) and a blank attendance sheet with names only,
//        grouped by team, kept by the sub; the flex-period roster when that day's schedule has it. Each
//        part starts a new page (.print-page), so she can drop pages in the print dialog.
//   i463 The conference sheet (A.2.7, q19): one page per student: name, course and period, the team by
//        its name only, this school year's attendance counts, checkpoints complete of total per
//        assignment, skill levels and trend (progressReport's one engine), certifications, the notes
//        she ticks in "Choose what to print" (unticked by default; the choice is never stored), and
//        room for her notes by hand. Contacts (B33's log) are not in this base: that part is left out.
// The guide day a class will reach on a day: one after the last guide day B31 recorded at End class
// for that class period before that day (db.settings 'end-class-guide-day-<period>-<YYYY-MM-DD>', for the
// same assignment), at most the assignment's last day; with none recorded, the calendar's day count
// (getSchoolDayPosition on that day).
// Never on any paper: an accommodation flag (B28: no paper reads accommodations), a student id beside a
// name, an email address, teammates' names, or another student's record.
// Privacy mode: each preview shows ids, not names, and Print is disabled with one line.
// No inline handlers: every control is wired with addEventListener.
// ============================================

const printouts = {
    GUIDE_PREFIX: 'end-class-guide-day-',   // B31's key (js/features/pacePatterns.js, guideDay.key)
    // s197: E4's room count is not loaded yet, and nothing in the data says when it is. Until then every
    // on-hand count prints "Room count not loaded yet" (never a guess) and no line is marked low.
    ROOM_COUNT_LOADED: false,
    NOT_LOADED: 'Room count not loaded yet',
    PRIVACY_LINE: 'Turn off Privacy mode to print names',
    // The same map as pages.dashboard.autoDetectSchedule (a non-instructional day's type to its schedule)
    SCHEDULE_FOR_TYPE: { 'delay-2hr': '2-hour-delay', 'delay-3hr': '3-hour-delay', 'early-dismissal': 'early-dismissal' },
    SCHEDULE_LABELS: { normal: 'Normal', '2-hour-delay': '2-Hour Delay', '3-hour-delay': '3-Hour Delay', 'early-dismissal': 'Early Dismissal' },
    _view: null,   // { kind, arg, chosen: Set of note ids } for the paper on screen; gone when it closes

    roomCountLoaded: function() { return this.ROOM_COUNT_LOADED === true; },
    privacyOn: function() { return typeof privacyMode !== 'undefined' && privacyMode.isOn(); },

    // ── Dates and the day's schedule (reads only) ──
    longDate: function(s) {
        const d = parseDateString(s);
        return d ? d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';
    },
    shortDate: function(s) {
        const d = parseDateString(String(s || '').slice(0, 10));
        return d ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
    },
    clock: function(hhmm) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
        return m ? `${((Number(m[1]) + 11) % 12) + 1}:${m[2]}` : '';
    },

    // The bell schedule a day uses: today, her manual choice if she made one; else the calendar's
    scheduleKeyFor: function(date, niDays) {
        if (date === getTodayString() && typeof pages !== 'undefined' && pages.dashboard && pages.dashboard.manualScheduleOverride) {
            const manual = pages.dashboard.manualScheduleOverride();
            if (manual) return manual;
        }
        const ni = nonInstructionalDayOn(date, niDays || []);
        return (ni && this.SCHEDULE_FOR_TYPE[ni.type]) || 'normal';
    },

    // That day's periods in bell order: [[period, { start, end }]]; with no bell schedule set up, the
    // periods that have a class (homeView.dayPeriods' rule), with no times
    dayPeriods: async function(date, niDays) {
        const key = this.scheduleKeyFor(date, niDays);
        const bell = await db.settings.get('bell-schedules');
        const all = (bell && bell.value) || {};
        const times = all[key] || all.normal || {};
        const list = Object.entries(times).filter(([p, t]) => p !== 'activePeriods' && t && t.start && t.end)
            .sort((a, b) => String(a[1].start).localeCompare(String(b[1].start)));
        if (list.length) return { key, list };
        const map = await db.settings.get('period-year-map');
        const ps = new Set(Object.entries((map && map.value) || {}).filter(([, id]) => id != null && id !== '').map(([p]) => String(p)));
        (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived').forEach(c => (c.periods || []).forEach(p => ps.add(String(p))));
        return { key, list: [...ps].sort((a, b) => Number(a) - Number(b)).map(p => [p, { start: '', end: '' }]) };
    },

    // The next school day after `date` (s730's calendar: weekends and no-school days skipped)
    nextSchoolDay: function(date, niDays) { return nextSchoolDateAfter(date, niDays || []); },

    // The prep list's day chip: the next five school days, the next one first (the default)
    prepDays: function(today, niDays) {
        const out = [];
        let d = today;
        for (let i = 0; i < 5; i++) { d = this.nextSchoolDay(d, niDays); if (!d) break; out.push(d); }
        return out;
    },

    // The sub packet's day chip: today before the last bell of a school day (the default), else the next
    // school day first; then the next school days
    subDays: async function(today, niDays) {
        const out = [];
        if (isSchoolDate(today, niDays)) {
            const { list } = await this.dayPeriods(today, niDays);
            const ends = list.map(([, t]) => t.end).filter(Boolean).sort();
            const now = new Date();
            const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
            if (!ends.length || hm < ends[ends.length - 1]) out.push(today);
        }
        return out.concat(this.prepDays(today, niDays)).slice(0, 5);
    },

    // ── Classes, assignments, the guide day (reads only) ──
    // The guide day the class will reach on `date`: { day, total, rule: 'recorded' | 'calendar', from }
    guideDayFor: async function(period, act, date, niDays) {
        const pos = getSchoolDayPosition(date, act.startDate, act.endDate, niDays || []);
        const total = pos ? pos.totalDays : 0;
        if (!total) return null;
        const prefix = this.GUIDE_PREFIX + String(period) + '-';
        const rows = (await db.settings.toArray()).filter(r => typeof r.key === 'string' && r.key.startsWith(prefix) && r.value
            && String(r.value.activityId) === String(act.id) && /^\d{4}-\d{2}-\d{2}$/.test(r.key.slice(prefix.length)) && r.key.slice(prefix.length) < date
            && Number(r.value.guideDay) >= 1);
        rows.sort((a, b) => a.key.localeCompare(b.key));
        const last = rows[rows.length - 1];
        // The queue's rule (v28): the newest row's guideDay + 1, capped at that row's guideDays
        // (the calendar's count when an older row has none)
        if (last) {
            const cap = Number(last.value.guideDays) >= 1 ? Number(last.value.guideDays) : total;
            return { day: Math.min(Number(last.value.guideDay) + 1, cap), total: cap, rule: 'recorded', from: last.key.slice(prefix.length) };
        }
        return { day: pos.currentDay, total, rule: 'calendar', from: null };
    },

    // Each class period of the day: { period, time, cls, act, guide } in bell order (the flex period too)
    periodsOn: async function(date) {
        const niDays = await getActiveNonInstructionalDays();
        const { key, list } = await this.dayPeriods(date, niDays);
        const out = [];
        for (const [p, t] of list) {
            if (p === 'wildcat') { out.push({ period: 'wildcat', time: t, cls: null, act: null, guide: null }); continue; }
            const cls = await homeView.classFor(p);
            if (!cls) continue;
            const act = await homeView.activeAssignment(cls, date);
            const guide = act ? await this.guideDayFor(p, act, date, niDays) : null;
            out.push({ period: String(p), time: t, cls, act, guide });
        }
        return { key, niDays, periods: out };
    },

    // The name on paper (Privacy mode: the id instead, on screen only, since Print is then off)
    who: function(s) {
        if (this.privacyOn()) return String(s.anonId || `Student ${s.id}`);
        return `${String(s.firstName || '').trim()} ${String(s.lastName || '').trim()}`.trim() || String(s.name || '').trim() || 'Student';
    },

    // ── i456 Tomorrow's prep list ──
    // "1 per student", "10 sheets per team", "2", "2 boxes" → { n, unit, per: 'student' | 'team' | 'class' }; null when not a number
    parseQuantity: function(q) {
        const s = String(q == null ? '' : q).trim();
        const m = /^(\d+(?:\.\d+)?)\s*(.*?)\s*(?:(?:per|\/|a|each)\s+(student|team|class|group)s?)?\s*$/i.exec(s);
        if (!m) return null;
        const per = (m[3] || 'class').toLowerCase();
        return { n: Number(m[1]), unit: m[2].trim(), per: per === 'group' ? 'team' : per };
    },

    // Pure. periods: [{ period, className, act, students, teams }]; inventory, checkouts → the merged list
    buildPrep: function({ date, periods, inventory, checkouts, loaded }) {
        const key = n => String(n || '').trim().toLowerCase();   // hubSync's rule: an item matches Inventory by name, any case
        const inv = new Map();
        for (const i of inventory || []) if (!i.deletedAt && !inv.has(key(i.name))) inv.set(key(i.name), i);
        const lines = new Map();
        const sources = [];
        for (const p of periods) {
            if (!p.act) continue;
            sources.push({ period: p.period, className: p.className, assignment: p.act.name || '', guide: p.guide, students: p.students, teams: p.teams });
            const items = [].concat(
                (Array.isArray(p.act.requiredTools) ? p.act.requiredTools : []).map(x => ({ ...x, kind: 'Tool' })),
                (Array.isArray(p.act.requiredMaterials) ? p.act.requiredMaterials : []).map(x => ({ ...x, kind: 'Material' })));
            for (const it of items) {
                const name = String(it.name || '').trim();
                if (!name) continue;
                const k = key(name);
                if (!lines.has(k)) lines.set(k, { name, kind: it.kind, parts: [] });
                const line = lines.get(k);
                if (line.kind !== it.kind) line.kind = 'Tool and material';
                const q = this.parseQuantity(it.quantity);
                const times = !q ? null : q.per === 'student' ? p.students : q.per === 'team' ? p.teams : 1;
                line.parts.push({ period: p.period, q, raw: String(it.quantity == null ? '' : it.quantity).trim(), total: q ? Math.round(q.n * times * 100) / 100 : null });
            }
        }
        const byPeriod = (a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b));
        const out = [...lines.values()].map(l => {
            // One total per unit; "sheet" and "sheets" are one unit (the longer spelling prints).
            // B32 fix 1 (META, Dec 22): a material is used up, so its total is the sum over the periods;
            // a tool is reused, so its total is the largest single period's need (4 saws in P1 and 4 in P3
            // is 4, not 8), and the line names that period ("most in one period (P<n>)").
            const tool = l.kind === 'Tool';
            const byUnit = new Map();
            for (const pt of l.parts) {
                if (pt.total == null) continue;
                const u = pt.q.unit.toLowerCase().replace(/s$/, '');
                const cur = byUnit.get(u) || { unit: '', per: new Map() };
                cur.unit = pt.q.unit.length > cur.unit.length ? pt.q.unit : cur.unit;
                cur.per.set(pt.period, Math.round(((cur.per.get(pt.period) || 0) + pt.total) * 100) / 100);
                byUnit.set(u, cur);
            }
            const totals = [...byUnit.values()].map(x => {
                const vals = [...x.per.values()];
                if (!tool) return { n: Math.round(vals.reduce((a, v) => a + v, 0) * 100) / 100, unit: x.unit, most: null };
                const n = Math.max(...vals);
                return { n, unit: x.unit, most: [...x.per.entries()].filter(([, v]) => v === n).map(([per]) => per).sort(byPeriod) };
            });
            const unknown = l.parts.filter(pt => pt.total == null);
            const total = totals.map(x => (x.unit ? `${x.n} ${x.unit}` : String(x.n)))
                .concat(unknown.length ? ['amount not given'] : []).join(' + ');
            // The period(s) with the largest need, for a tool with one numeric total (ties: every such period)
            const most = tool && totals.length === 1 ? totals[0].most : null;
            const item = inv.get(key(l.name)) || null;
            const available = item ? inventoryAvailable(item, checkouts) : null;
            const onHand = !item ? 'Not in Inventory' : loaded ? String(available) : this.NOT_LOADED;
            // Low: the Shopping list's reorder-at rule (row #207); for a tool also when what is on hand is
            // under the tool's total (the most one period needs at once)
            const shortTool = tool && totals.length === 1 && !unknown.length && item && available < totals[0].n;
            return {
                name: l.name, kind: l.kind, total, most,
                periods: [...new Set(l.parts.map(pt => pt.period))].sort(byPeriod),
                parts: l.parts.map(pt => ({ period: pt.period, text: pt.raw || 'amount not given', total: pt.q && pt.q.per !== 'class' ? pt.total : null, unit: pt.q ? pt.q.unit : '' })),
                location: item ? (String(item.location || '').trim() || 'Location not listed') : 'Not in Inventory',
                onHand,
                low: !!(item && loaded && (inventoryLow(item, checkouts) || shortTool))
            };
        }).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        return { date, lines: out, sources };
    },

    gatherPrep: async function(date) {
        const day = await this.periodsOn(date);
        const periods = [];
        for (const p of day.periods) {
            if (p.period === 'wildcat' || !p.act) continue;
            periods.push({
                period: p.period, className: p.cls.name || '', act: p.act, guide: p.guide,
                students: (await homeView.periodStudents(p.period)).length,
                teams: (await homeView.periodTeams(p.cls, p.period)).length
            });
        }
        return this.buildPrep({
            date, periods, inventory: await db.inventory.toArray(), checkouts: await db.checkouts.toArray(), loaded: this.roomCountLoaded()
        });
    },

    prepHtml: function(r) {
        const E = escapeHtml;
        const rows = r.lines.map(l => `<tr class="prep-list__line print-avoid-break">
                <td><strong>${E(l.name)}</strong><div class="prep-list__kind">${E(l.kind)}</div></td>
                <td>${E(l.total)} for this assignment${l.most ? `, most in one period (${l.most.map(p => 'P' + E(p)).join(', ')})` : ''}<div class="prep-list__parts">${l.parts.map(pt => `P${E(pt.period)}: ${E(pt.text)}${pt.total != null ? ` = ${E(String(pt.total))}${pt.unit ? ' ' + E(pt.unit) : ''}` : ''}`).join('; ')}</div></td>
                <td>${l.periods.map(p => 'P' + E(p)).join(', ')}</td>
                <td>${E(l.location)}</td>
                <td>${E(l.onHand)}</td>
                <td>${l.low ? '<span class="print-mark">Low</span>' : ''}</td>
            </tr>`).join('');
        const src = r.sources.map(s => `<li>P${E(s.period)} · ${E(s.className)} · ${E(s.assignment)}${s.guide ? ` · Day ${s.guide.day} of ${s.guide.total} (${s.guide.rule === 'recorded' ? 'one after the day recorded at End class' : 'from the calendar'})` : ''} · ${s.students} student${s.students === 1 ? '' : 's'}, ${s.teams} team${s.teams === 1 ? '' : 's'}</li>`).join('');
        return `<header class="print-head printouts__head">
                <h2 class="printouts__title">Prep list</h2>
                <div class="printouts__meta">${E(this.longDate(r.date))} · ${r.lines.length} item${r.lines.length === 1 ? '' : 's'} · teacher copy</div>
            </header>
            <section class="print-page prep-list">
            ${r.lines.length ? `<table class="printouts__table prep-list__table">
                <thead><tr><th>Item</th><th>Needed</th><th>Periods</th><th>Where it is kept</th><th>On hand</th><th>Low</th></tr></thead>
                <tbody>${rows}</tbody></table>`
                : '<p class="printouts__none">No tools or materials are listed on the assignments that day\'s classes are on.</p>'}
            ${r.sources.length ? `<h3 class="printouts__h3">Counted from</h3><ul class="prep-list__sources">${src}</ul>`
                : '<p class="printouts__none">No class has an active assignment that day.</p>'}
            <p class="printouts__foot">"Low" uses the Shopping list's reorder-at rule, and also marks a tool when fewer are on hand than its total. Totals are for the whole assignment, not for one day. A tool's total is the most one period needs at once; a material's total adds every period.</p>
            </section>`;
    },

    // ── i457 The sub packet ──
    gatherSub: async function(date) {
        const day = await this.periodsOn(date);
        const flex = state.flexPeriodName || 'Wildcat';
        const students = excludeDeleted(await db.students.toArray());
        const byId = new Map(students.map(s => [String(s.id), s]));
        const members = (await db.teamMembers.toArray()).filter(m => !m.deletedAt);
        const parts = [];
        for (const p of day.periods) {
            if (p.period === 'wildcat') {
                const regular = await pages.dashboard.wildcatEnrolledIds();
                const signed = excludeDeleted(await db.wildcatSchedule.where('targetDate').equals(date).toArray())
                    .filter(r => ['pending', 'attendance-created', 'emailed'].includes(r.status)).map(r => String(r.studentId));
                const ids = [...new Set([...regular, ...signed])].filter(id => byId.has(id) && (byId.get(id).status || 'active') === 'active');
                parts.push({
                    kind: 'wildcat', period: 'wildcat', time: p.time, label: flex,
                    rows: ids.map(id => byId.get(id)).sort(sortByStudentName).map(s => ({ name: this.who(s), how: regular.has(String(s.id)) ? 'Regular' : 'Signed up' }))
                });
                continue;
            }
            const roster = await homeView.periodStudents(p.period);
            const teams = await homeView.periodTeams(p.cls, p.period);
            const inTeam = new Map();
            for (const t of teams) for (const m of members.filter(x => x.teamId === t.id)) if (!inTeam.has(String(m.studentId))) inTeam.set(String(m.studentId), t);
            const groups = teams.map(t => ({ team: t.name || 'Team', rows: roster.filter(s => inTeam.get(String(s.id)) === t).map(s => this.who(s)) })).filter(g => g.rows.length);
            const loose = roster.filter(s => !inTeam.has(String(s.id))).map(s => this.who(s));
            if (loose.length) groups.push({ team: teams.length ? 'Not on a team' : '', rows: loose });
            let steps = null, stepNote = '';
            if (!p.act) stepNote = 'No assignment is active for this class that day.';
            else if (!stepPacket.hasSteps(p.act)) stepNote = 'This assignment has no steps to print.';
            else {
                const packet = stepPacket.build({ activity: p.act, className: p.cls.name || '' });
                if (packet.byDay && p.guide) packet.days = packet.days.filter(d => d.number === p.guide.day);
                if (!packet.days.length) stepNote = `The steps have no Day ${p.guide ? p.guide.day : ''}.`;
                else steps = packet;
            }
            parts.push({ kind: 'class', period: p.period, time: p.time, className: p.cls.name || '', act: p.act, guide: p.guide, steps, stepNote, groups, count: roster.length });
        }
        return { date, key: day.key, flex, parts };
    },

    subHtml: function(r) {
        const E = escapeHtml;
        const time = t => (t && t.start ? `${this.clock(t.start)} to ${this.clock(t.end)}` : '');
        const label = p => (p.kind === 'wildcat' ? p.label : `Period ${p.period}`);
        const cover = `<section class="print-page sub-packet__cover">
                <header class="print-head printouts__head">
                    <h2 class="printouts__title">Sub packet</h2>
                    <div class="printouts__meta">${E(this.longDate(r.date))} · ${E(this.SCHEDULE_LABELS[r.key] || r.key)} schedule</div>
                </header>
                <table class="printouts__table sub-packet__bell"><thead><tr><th>Period</th><th>Time</th><th>Class</th><th>Assignment</th></tr></thead><tbody>
                ${r.parts.map(p => `<tr><td>${E(label(p))}</td><td>${E(time(p.time))}</td><td>${p.kind === 'wildcat' ? 'Flex period' : E(p.className)}</td><td>${p.act ? E(p.act.name || '') + (p.guide ? ` · Day ${p.guide.day} of ${p.guide.total}` : '') : ''}</td></tr>`).join('')}
                </tbody></table>
                <p class="printouts__foot">Each class has its steps for the day, then an attendance sheet. Keep the attendance sheets for the teacher.</p>
            </section>`;
        const attendance = p => `<section class="print-page sub-packet__attendance" data-period="${E(p.period)}">
                <header class="print-head printouts__head"><h2 class="printouts__title">Attendance · ${E(label(p))}${p.className ? ' · ' + E(p.className) : ''}</h2>
                <div class="printouts__meta">${E(this.longDate(r.date))} · ${p.count} student${p.count === 1 ? '' : 's'} · keep this sheet for the teacher</div></header>
                ${p.groups.length ? p.groups.map(g => `<div class="print-avoid-break sub-packet__group">${g.team ? `<h3 class="printouts__h3">${E(g.team)}</h3>` : ''}
                    <table class="printouts__table sub-packet__sheet"><thead><tr><th>Name</th><th>Here</th><th>Absent</th><th>Late</th><th>Notes</th></tr></thead><tbody>
                    ${g.rows.map(n => `<tr><td class="sub-packet__name">${E(n)}</td><td><span class="print-box" aria-hidden="true"></span></td><td><span class="print-box" aria-hidden="true"></span></td><td><span class="print-box" aria-hidden="true"></span></td><td class="sub-packet__notes"></td></tr>`).join('')}
                    </tbody></table></div>`).join('') : '<p class="printouts__none">No students are enrolled in this period.</p>'}
            </section>`;
        const steps = p => `<section class="print-page sub-packet__steps" data-period="${E(p.period)}">
                ${p.steps ? `<div class="step-packet">${stepPacket.html(p.steps)}</div>`
                    : `<header class="print-head printouts__head"><h2 class="printouts__title">${E(label(p))} · ${E(p.className)}</h2></header><p class="printouts__none">${E(p.stepNote)}</p>`}
            </section>`;
        const wildcat = p => `<section class="print-page sub-packet__wildcat">
                <header class="print-head printouts__head"><h2 class="printouts__title">${E(p.label)} roster</h2>
                <div class="printouts__meta">${E(this.longDate(r.date))}${time(p.time) ? ' · ' + E(time(p.time)) : ''} · ${p.rows.length} student${p.rows.length === 1 ? '' : 's'}</div></header>
                ${p.rows.length ? `<table class="printouts__table sub-packet__sheet"><thead><tr><th>Name</th><th>On the list as</th><th>Here</th></tr></thead><tbody>
                ${p.rows.map(x => `<tr><td class="sub-packet__name">${E(x.name)}</td><td>${E(x.how)}</td><td><span class="print-box" aria-hidden="true"></span></td></tr>`).join('')}</tbody></table>`
                    : '<p class="printouts__none">Nobody is on the list for this day.</p>'}
            </section>`;
        return cover + r.parts.map(p => (p.kind === 'wildcat' ? wildcat(p) : steps(p) + attendance(p))).join('');
    },

    // ── i463 The conference sheet ──
    gatherConference: async function(studentIds, classId) {
        const S = x => String(x);
        const year = await getActiveSchoolYear();
        const yearRow = await db.settings.get('school-year');
        const since = (yearRow && yearRow.value && yearRow.value.start) || `${String(year).slice(0, 4)}-07-01`;
        const niDays = await getActiveNonInstructionalDays();
        const [classes, enrollments, attendance, activities, checkpoints, completions, teams, members, certs, inventory, notes] = await Promise.all([
            db.classes.toArray(), db.enrollments.toArray(), db.attendance.toArray(), db.activities.toArray(), db.checkpoints.toArray(),
            db.checkpointCompletions.toArray(), db.teams.toArray(), db.teamMembers.toArray(), db.certifications.toArray(), db.inventory.toArray(), db.notes.toArray()
        ]);
        const map = ((await db.settings.get('period-year-map')) || {}).value || {};
        const out = [];
        for (const id of studentIds) {
            const student = await db.students.get(Number(id));
            if (!student || student.deletedAt) continue;
            const sid = S(student.id);
            const periods = enrollments.filter(e => !e.deletedAt && S(e.studentId) === sid && (!e.schoolYear || e.schoolYear === year) && e.period !== 'wildcat').map(e => S(e.period));
            const fromMap = periods.map(p => map[p]).find(x => x != null && x !== '');
            const cid = classId != null ? classId : (fromMap != null ? fromMap : student.classId);
            const cls = classes.find(c => S(c.id) === S(cid)) || null;
            const myPeriods = [...new Set(periods.filter(p => cls && (S(map[p]) === S(cls.id) || (cls.periods || []).map(S).includes(p))))].sort();
            // Attendance this school year, by the student page's rule (row #85): no-school days left out
            const att = attendance.filter(a => !a.deletedAt && S(a.studentId) === sid && a.date >= since && !isNoSchoolDate(a.date, niDays));
            const absent = att.filter(a => String(a.status || '').toLowerCase() === 'absent').length;
            const late = att.filter(a => String(a.status || '').toLowerCase() === 'late').length;
            // Checkpoints per assignment this year: complete of total
            const acts = activities.filter(a => !a.deletedAt && cls && S(a.classId) === S(cls.id) && a.status !== 'archived' && (!a.endDate || a.endDate >= since))
                .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')));
            const cpRows = acts.map(a => {
                const cps = checkpoints.filter(c => !c.deletedAt && S(c.activityId) === S(a.id));
                const ids = new Set(cps.map(c => S(c.id)));
                const done = new Set(completions.filter(c => !c.deletedAt && c.completed && S(c.studentId) === sid && ids.has(S(c.checkpointId))).map(c => S(c.checkpointId))).size;
                return { name: a.name || 'Assignment', done, total: cps.length };
            }).filter(x => x.total > 0);
            // The team by its name only (this class's team first)
            const myTeams = members.filter(m => !m.deletedAt && S(m.studentId) === sid).map(m => teams.find(t => S(t.id) === S(m.teamId))).filter(t => t && !t.deletedAt);
            const team = myTeams.find(t => cls && S(t.classId) === S(cls.id)) || myTeams[0] || null;
            const report = await progressReport.gather(student.id, cls ? cls.id : null, '');
            const skills = report ? [].concat(report.technical, report.professional).map(s => ({ skillId: s.skillId, name: s.name, level: s.level, trend: s.trendText })) : [];
            const certRows = certs.filter(c => !c.deletedAt && S(c.studentId) === sid).map(c => {
                const tool = inventory.find(i => S(i.id) === S(c.toolId));
                return { name: tool ? tool.name : 'Tool', date: String(c.certifiedAt || '').slice(0, 10) };
            }).sort((a, b) => a.name.localeCompare(b.name));
            const myNotes = excludeDeleted(notes).filter(n => n.entityType === 'student' && S(n.entityId) === sid && String(n.content || '').trim())
                .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
                .map(n => ({ id: S(n.id), text: String(n.content).trim(), date: String(n.createdAt || '').slice(0, 10) }));
            out.push({
                studentId: sid, name: this.who(student), className: cls ? cls.name || '' : '', periods: myPeriods,
                team: team ? team.name || '' : '',
                attendance: { present: att.length - absent - late, absent, late },
                checkpoints: cpRows, skills, certs: certRows, notes: myNotes
            });
        }
        return { since, today: getTodayString(), sheets: out };
    },

    conferenceHtml: function(r, chosen) {
        const E = escapeHtml;
        const pick = chosen || new Set();
        const page = s => {
            const notes = s.notes.filter(n => pick.has(n.id));
            return `<section class="print-page conference-sheet" data-student-id="${E(s.studentId)}">
                <header class="print-head printouts__head">
                    <h2 class="printouts__title">${E(s.name)}</h2>
                    <div class="printouts__meta">${[s.className, s.periods.length ? s.periods.map(p => 'Period ' + p).join(', ') : '', 'Family conference', this.shortDate(r.today)].filter(Boolean).map(E).join(' · ')}</div>
                </header>
                <p class="conference-sheet__team"><strong>Team:</strong> ${s.team ? E(s.team) : 'Not on a team'}</p>
                <h3 class="printouts__h3">Attendance this school year</h3>
                <p class="conference-sheet__attendance">${s.attendance.present} present · ${s.attendance.absent} absent · ${s.attendance.late} late</p>
                <h3 class="printouts__h3">Checkpoints</h3>
                ${s.checkpoints.length ? `<table class="printouts__table"><thead><tr><th>Assignment</th><th>Checkpoints complete</th></tr></thead><tbody>${s.checkpoints.map(c => `<tr><td>${E(c.name)}</td><td>${c.done} of ${c.total}</td></tr>`).join('')}</tbody></table>` : '<p class="printouts__none">No checkpoints this school year yet.</p>'}
                <h3 class="printouts__h3">Skills</h3>
                ${s.skills.length ? `<table class="printouts__table"><thead><tr><th>Skill</th><th>Level now</th><th>Trend: ratings so far (oldest first)</th></tr></thead><tbody>${s.skills.map(k => `<tr class="conference-sheet__skill" data-skill-id="${E(k.skillId)}"><td>${E(k.name)}</td><td>${E(k.level)}</td><td>${E(k.trend)}</td></tr>`).join('')}</tbody></table>` : '<p class="printouts__none">No skills rated yet.</p>'}
                <h3 class="printouts__h3">Certifications</h3>
                ${s.certs.length ? `<ul class="conference-sheet__list">${s.certs.map(c => `<li>${E(c.name)}${c.date ? ` (${E(this.shortDate(c.date))})` : ''}</li>`).join('')}</ul>` : '<p class="printouts__none">No tool certifications yet.</p>'}
                ${notes.length ? `<h3 class="printouts__h3">Notes</h3><ul class="conference-sheet__list conference-sheet__notes">${notes.map(n => `<li>${n.date ? E(this.shortDate(n.date)) + ': ' : ''}${E(n.text)}</li>`).join('')}</ul>` : ''}
                <h3 class="printouts__h3">Notes from the conference</h3>
                <div class="conference-sheet__write" aria-hidden="true"></div>
            </section>`;
        };
        return r.sheets.length ? r.sheets.map(page).join('') : '<p class="printouts__none">No students to print.</p>';
    },

    // "Choose what to print": the notes, unticked; nothing stored (the choice lives in this._view)
    chooserHtml: function(r) {
        const E = escapeHtml;
        const all = r.sheets.filter(s => s.notes.length);
        if (!all.length) return '<p class="form-helper printouts__chooser-none">Choose what to print: no notes to add.</p>';
        return `<fieldset class="printouts__chooser"><legend>Choose what to print</legend>
            ${all.map(s => `<div class="printouts__chooser-group">${r.sheets.length > 1 ? `<p class="printouts__chooser-who">${E(s.name)}</p>` : ''}
                ${s.notes.map(n => `<label class="printouts__choice"><input type="checkbox" class="printouts-note" data-note-id="${E(n.id)}"> Note${n.date ? ' · ' + E(this.shortDate(n.date)) : ''}: ${E(n.text.length > 80 ? n.text.slice(0, 79) + '…' : n.text)}</label>`).join('')}
            </div>`).join('')}
            <p class="form-helper">Notes print only when ticked. Nothing here is saved.</p></fieldset>`;
    },

    // ── The screen (inside #app, so the PIN lock hides it with the rest of the app) ──
    TITLES: { prep: 'Prep list', sub: 'Sub packet', conference: 'Conference sheets' },
    open: async function(kind, arg) {
        try {
            this._view = { kind, arg, chosen: new Set(), data: null };
            let el = document.getElementById('printouts-screen');
            if (!el) {
                el = document.createElement('div');
                el.id = 'printouts-screen';
                el.className = 'print-screen';
                el.setAttribute('role', 'dialog');
                el.setAttribute('aria-modal', 'true');
                (document.getElementById('app') || document.body).appendChild(el);
            }
            const title = kind === 'conference' && arg && arg.studentId != null ? 'Conference sheet' : this.TITLES[kind];
            el.setAttribute('aria-label', title);
            const priv = this.privacyOn();
            const helper = {
                prep: 'For you only: no student names. Nothing is saved or changed.',
                sub: 'A substitute sees this paper: student names, the steps and the rosters. Each part starts a new page, so you can leave pages out in the print dialog. Nothing is saved or changed.',
                conference: 'A family may get this paper. Accommodation flags and other students never print. Nothing is saved or changed.'
            }[kind];
            el.innerHTML = `<div class="print-toolbar">
                    <div class="print-toolbar__row">
                        <strong>${escapeHtml(title)}</strong>
                        <span class="printouts__spacer"></span>
                        <button type="button" class="btn btn--primary" id="printouts-print"${priv ? ' disabled aria-describedby="printouts-privacy-line"' : ''}>${icon('printer')}Print</button>
                        <button type="button" class="btn btn--secondary" id="printouts-close">Close</button>
                    </div>
                    ${priv ? `<p class="form-helper printouts__privacy" id="printouts-privacy-line">${escapeHtml(this.PRIVACY_LINE)}</p>` : ''}
                    <p class="form-helper printouts__helper">${escapeHtml(helper)}</p>
                    <div id="printouts-chooser"></div>
                </div>
                <div class="print-sheet printouts" id="printouts-sheet" data-paper="${escapeHtml(kind)}"></div>`;
            el.querySelector('#printouts-print').addEventListener('click', () => this.print());
            el.querySelector('#printouts-close').addEventListener('click', () => this.close());
            document.body.classList.add('print-sheet-open');
            await this.renderSheet();
        } catch (err) {
            console.error('Printout failed', err);
            ui.showToast('Failed to build the paper', 'error');
        }
    },

    renderSheet: async function() {
        const v = this._view;
        const sheet = document.getElementById('printouts-sheet');
        if (!v || !sheet) return;
        if (v.kind === 'prep') sheet.innerHTML = this.prepHtml(await this.gatherPrep(v.arg.date));
        else if (v.kind === 'sub') sheet.innerHTML = this.subHtml(await this.gatherSub(v.arg.date));
        else {
            if (!v.data) {
                const ids = v.arg.studentId != null ? [v.arg.studentId] : await masteryEngine.classStudentIds(v.arg.classId);
                const students = (await db.students.bulkGet(ids.map(Number))).filter(Boolean).sort(sortByStudentName);
                v.data = await this.gatherConference(students.map(s => s.id), v.arg.studentId != null ? null : v.arg.classId);
                const box = document.getElementById('printouts-chooser');
                if (box) {
                    box.innerHTML = this.chooserHtml(v.data);
                    box.querySelectorAll('.printouts-note').forEach(cb => cb.addEventListener('change', () => {
                        if (cb.checked) v.chosen.add(cb.dataset.noteId); else v.chosen.delete(cb.dataset.noteId);
                        document.getElementById('printouts-sheet').innerHTML = this.conferenceHtml(v.data, v.chosen);
                    }));
                }
            }
            sheet.innerHTML = this.conferenceHtml(v.data, v.chosen);
        }
    },

    print: function() {
        if (this.privacyOn()) { ui.showToast(this.PRIVACY_LINE, 'info'); return; }
        window.print();
    },

    close: function() {
        const el = document.getElementById('printouts-screen');
        if (el) el.remove();   // the chooser's ticks go with it
        document.body.classList.remove('print-sheet-open');
        this._view = null;
    },

    // ── C2's Print sheet (#modal-printouts): three choices, nothing remembered ──
    showSheet: async function() {
        const today = getTodayString();
        const niDays = await getActiveNonInstructionalDays();
        const fill = (id, days) => {
            const sel = document.getElementById(id);
            if (!sel) return;
            sel.textContent = '';
            days.forEach(d => { const o = document.createElement('option'); o.value = d; o.textContent = (d === today ? 'Today, ' : '') + this.shortDate(d); sel.appendChild(o); });
        };
        fill('printouts-prep-day', this.prepDays(today, niDays));
        fill('printouts-sub-day', await this.subDays(today, niDays));
        const cls = document.getElementById('printouts-class');
        if (cls) {
            cls.textContent = '';
            const classes = (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived').sort((a, b) => String(a.name).localeCompare(String(b.name)));
            classes.forEach(c => { const o = document.createElement('option'); o.value = String(c.id); o.textContent = c.name || 'Class'; cls.appendChild(o); });
            document.getElementById('printouts-open-conference').disabled = !classes.length;
        }
        ui.showModal('modal-printouts');
    },

    hideSheet: function() { ui.hideModal('modal-printouts'); },

    openFromSheet: async function(kind) {
        const val = id => (document.getElementById(id) || {}).value;
        this.hideSheet();
        if (kind === 'prep') await this.open('prep', { date: val('printouts-prep-day') });
        else if (kind === 'sub') await this.open('sub', { date: val('printouts-sub-day') });
        else await this.open('conference', { classId: Number(val('printouts-class')) });
    },

    init: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('home-print', () => this.showSheet());
        on('printouts-sheet-close', () => this.hideSheet());
        on('printouts-sheet-done', () => this.hideSheet());
        on('printouts-open-prep', () => this.openFromSheet('prep'));
        on('printouts-open-sub', () => this.openFromSheet('sub'));
        on('printouts-open-conference', () => this.openFromSheet('conference'));
        // The student page's header is redrawn for each student: one listener on the document
        document.addEventListener('click', e => {
            const btn = e.target && e.target.closest ? e.target.closest('#student-print-conference') : null;
            if (btn && btn.dataset.studentId) this.open('conference', { studentId: Number(btn.dataset.studentId) });
        });
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => printouts.init());
else printouts.init();
