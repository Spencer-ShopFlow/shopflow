// ============================================
// R4 END CLASS KEEPERS (K0-K3), Beta B29 (i590, i403), teacher view only
// Her three R4 keepers (Oct 31 dream session, her yes; ShopFlow_Task_ClaudeCode_R4_v1.md), placed in
// today's End Class dialog (META's ruling R4; no board draws them):
//   K1 Suggested groups, in the "next Wildcat" step: students stuck on the same checkpoint, together.
//      Ticking a group ticks its students in that step's own pick list; only the step's existing save
//      (Save Wildcat List, or Complete End of Class) stores anything.
//   K2 This week's win, when End Class opens for a period on Friday: one card per period, card only.
//   K3 Cleanup board: counts only, full screen, opened by her "Show cleanup board" tap and nothing else.
// K0: in privacy mode (s920) K1 and K2 are not drawn at all (absent from the page, not hidden). K3 shows
// counts only, so it is the same board either way.
// Nothing here sends anything, adds a network request, or writes to the database: it reads what the app
// already holds on this device. No email from the win card, ever.
// ============================================

// K1: a suggested group needs at least 2 students (her ruling, Oct 31: no group of one)
let WILDCAT_GROUP_MIN_SIZE = 2;   // let, not const: a test sets it to 3 to prove it drives the list (K1b)
// K2: the win card shows on Friday (Date.getDay(): 5 = Friday) (her ruling, Oct 31: "Friday wins")
const WINS_WEEKDAY = 5;
// K2: one win per period (her ruling, Oct 31: one student for that period)
const WINS_PER_PERIOD = 1;
// K2: a student with no engine score before Monday starts the week at 50 (the R4 spec's prior-score rule)
const WINS_PRIOR_SCORE = 50;

const endClassKeepers = {
    // ---- K1: Suggested groups ----
    // B14 fix 2 (META): on screen "behind" means behindList.compute only (B31's "Behind on checkpoints").
    // These groups come from alertsEngine.checkpointBehind's team pace, so they are labelled
    // "Same checkpoint pace" and no K1 label, hint or line says "behind".

    // The bottleneck the dashboard's behind rule names for a student: the first checkpoint, in the
    // assignment's own order, after the highest one ticked (the rule's "At Checkpoint n").
    nextCheckpoint: function(checkpoints, activityId, highest) {
        return checkpoints.filter(c => !c.deletedAt && c.activityId === activityId)
            .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0))
            .find(c => (Number(c.number) || 0) > highest) || null;
    },

    // Pure. behind: alertsEngine.checkpointBehind's result (no absence skip); roster: Map id -> student
    // (this period's live students); absentIds: Set of ids absent today in a class period.
    // One group per student: the first entry the rule names (its own order: type 1, then type 2).
    groups: function({ behind, roster, checkpoints, absentIds, minSize }) {
        const min = minSize == null ? WILDCAT_GROUP_MIN_SIZE : minSize;
        const placed = new Map();   // student id -> { cp, activity }
        const place = (sid, activity, highest) => {
            if (placed.has(sid) || !roster.has(sid)) return;
            const cp = this.nextCheckpoint(checkpoints, activity.id, highest);
            if (cp) placed.set(sid, { cp, activity });
        };
        for (const e of behind.students) place(e.studentId, e.activity, e.highest);
        for (const e of behind.teams) for (const sid of e.members) place(sid, e.activity, e.highest);
        const byCp = new Map();
        for (const [sid, p] of placed) {
            if (!byCp.has(p.cp.id)) byCp.set(p.cp.id, { cp: p.cp, activity: p.activity, students: [] });
            byCp.get(p.cp.id).students.push({ student: roster.get(sid), absent: absentIds.has(sid) });
        }
        const total = actId => checkpoints.filter(c => !c.deletedAt && c.activityId === actId).length;
        return [...byCp.values()].filter(g => g.students.length >= min)
            .map(g => ({
                key: 'cp' + g.cp.id,
                what: `Checkpoint ${g.cp.number} of ${total(g.activity.id)}, ${g.activity.name || 'Assignment'}`,
                students: g.students.sort((a, b) => sortByStudentName(a.student, b.student))
            }))
            .sort((a, b) => b.students.length - a.students.length || a.what.localeCompare(b.what));
    },

    // ---- K2: This week's win ----

    dow: function(dateStr) {
        const p = String(dateStr).split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]).getDay();
    },

    // Monday of the week `today` is in
    monday: function(today) {
        const d = this.dow(today);
        return addDaysToDateString(today, d === 0 ? -6 : 1 - d);
    },

    // Is `today` the week's wins day? WINS_WEEKDAY, or, if that is a no-school day, the last school day
    // of the week before it (s730's one school-day check, isSchoolDate).
    isWinsDay: function(today, niDays) {
        if (!isSchoolDate(today, niDays || [])) return false;
        const target = addDaysToDateString(this.monday(today), WINS_WEEKDAY - 1);
        for (let d = target; d >= this.monday(today); d = addDaysToDateString(d, -1)) {
            if (isSchoolDate(d, niDays || [])) return d === today;
        }
        return false;
    },

    // The engine's tier line a rise crosses (the highest), or null. lines: REGRESSION_TIER_LINES (R2).
    tierJump: function(prior, now, lines) {
        const crossed = (lines || REGRESSION_TIER_LINES).filter(l => prior < l && now >= l);
        return crossed.length ? Math.max(...crossed) : null;
    },

    // An engine step's date, on this device's calendar
    stepDate: function(at) { return formatDateString(String(at || '')); },

    // steps: the engine's score after each rating ([{ at, score }], masteryEngine.scoreHistory's steps,
    // in order). This week's score is the latest recorded from Monday to today; the prior score is the
    // last recorded before Monday, else WINS_PRIOR_SCORE. null when there is no score this week.
    weekRise: function(steps, monday, today, lines) {
        let now = null, at = null, prior = null;
        for (const s of steps) {
            const d = this.stepDate(s.at);
            if (d < monday) prior = s.score;
            else if (d <= today) { now = s.score; at = s.at; }
        }
        if (now === null) return null;
        if (prior === null) prior = WINS_PRIOR_SCORE;
        return { prior, now, rise: now - prior, at, line: this.tierJump(prior, now, lines) };
    },

    // Pure. pairs: [{ student, skill, steps }]. The largest rise with a tier jump wins; a tie goes to the
    // more recent score, then to the lowest uid (the same choice on both devices).
    pickWins: function(pairs, monday, today, lines) {
        const c = [];
        for (const p of pairs) {
            const r = this.weekRise(p.steps, monday, today, lines);
            if (r && r.line !== null) c.push({ student: p.student, skill: p.skill, ...r });
        }
        const uid = s => String(s.uid || s.id);
        c.sort((a, b) => b.rise - a.rise || String(b.at).localeCompare(String(a.at)) || uid(a.student).localeCompare(uid(b.student)));
        return c.slice(0, WINS_PER_PERIOD);
    },

    lineName: function(line) {
        const key = Object.keys(MASTERY_DEFAULTS.levelValues).find(k => MASTERY_DEFAULTS.levelValues[k] === line);
        return key ? masteryEngine.LEVEL_NAMES[key] : String(line);
    },

    // ---- Loading (reads only) ----
    // pickable: the ids in End Class's own Wildcat pick list (render passes them), so K1 only names
    // students that list holds and ticking a group always ticks every name it shows (B29 fix 2)
    load: async function(period, pickable) {
        const today = getTodayString();
        const niDays = await getActiveNonInstructionalDays();
        const mapRow = await db.settings.get('period-year-map');
        const classId = mapRow && mapRow.value ? parseInt(mapRow.value[period]) : NaN;
        const activeYear = await getActiveSchoolYear();
        // This period's live students: enrolled this year, enrollment not ended, not deleted or archived
        const students = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
        const live = new Map(students.map(s => [s.id, s]));
        const roster = new Map();
        for (const e of await db.enrollments.toArray()) {
            if (e.deletedAt || String(e.period) !== String(period) || (e.schoolYear && e.schoolYear !== activeYear) || enrollmentEnded(e, today)) continue;
            if (live.has(e.studentId)) roster.set(e.studentId, live.get(e.studentId));
        }
        const activities = Number.isFinite(classId)
            ? excludeDeleted(await db.activities.toArray()).filter(a => a.status === 'active' && a.classId === classId) : [];
        const checkpoints = excludeDeleted(await db.checkpoints.toArray());
        // "Absent today": an attendance row for today, in a class period (not Wildcat), status 'absent' (the
        // same set the dashboard's alerts read)
        const absentIds = new Set((await db.attendance.where('date').equals(today).toArray())
            .filter(a => a.status === 'absent' && a.period !== 'wildcat').map(a => parseInt(a.studentId) || a.studentId));
        const behind = alertsEngine.checkpointBehind({
            activities, checkpoints, completions: await db.checkpointCompletions.toArray(), teamMembers: await db.teamMembers.toArray(),
            studentMap: live, teams: excludeDeleted(await db.teams.toArray()), submissions: await db.submissions.toArray(), todayStr: today,
            skipStudents: new Set()   // K1f: a student absent today stays in their group, labelled
        });
        const pickRoster = pickable ? new Map([...roster].filter(([id]) => pickable.has(String(id)))) : roster;
        const out = { today, groups: this.groups({ behind, roster: pickRoster, checkpoints, absentIds }), winsDay: this.isWinsDay(today, niDays), wins: [] };
        if (out.winsDay && Number.isFinite(classId)) {
            const mode = await getClassMasteryMode(classId);
            if (isSkillsGradedMode(mode)) {
                const cfg = await masteryEngine.configFor(classId);
                const m = mode === 'current-best' ? 'current-best' : 'weighted-average';
                const actIds = new Set(excludeDeleted(await db.activities.toArray()).filter(a => a.classId === classId).map(a => a.id));
                const skills = new Map(excludeDeleted(await db.skills.toArray()).map(k => [k.id, k]));
                const by = new Map();
                for (const o of excludeDeleted(await db.skillObservations.toArray())) {
                    if (!actIds.has(o.activityId) || !roster.has(o.studentId)) continue;
                    const k = o.studentId + '|' + o.skillId;
                    if (!by.has(k)) by.set(k, []);
                    by.get(k).push(o);
                }
                const pairs = [];
                for (const [k, obs] of by) {
                    const [sid, skillId] = k.split('|').map(Number);
                    pairs.push({ student: roster.get(sid), skill: skills.get(skillId) || { name: 'Skill ' + skillId }, steps: masteryEngine.scoreHistory(obs, cfg, m).steps });
                }
                out.wins = this.pickWins(pairs, this.monday(today), today, REGRESSION_TIER_LINES);
            }
        }
        return out;
    },

    // ---- Drawing ----
    privacyOn: function() {
        return typeof privacyMode !== 'undefined' && privacyMode.isOn();
    },

    flexName: function() {
        return state.flexPeriodName;   // the setting (row #286), never the word itself
    },

    clear: function() {
        ['end-class-wildcat-groups', 'end-class-wins-card'].forEach(id => { const el = document.getElementById(id); if (el) el.remove(); });
        this.updatePicked();
    },

    // Called when End Class has drawn a period's lists (modals.loadEndClassTeams)
    render: async function(period) {
        const loadId = this._loadId = (this._loadId || 0) + 1;
        this.clear();
        if (!period || period === 'wildcat' || this.privacyOn()) return;   // K0: not drawn at all
        // K1 draws only from the students End Class's Wildcat pick list holds (one student set, no new write)
        const pickable = new Set([...document.querySelectorAll('.wildcat-student-checkbox')].map(c => String(c.value)));
        const d = await this.load(period, pickable);
        if (loadId !== this._loadId) return;
        const list = document.getElementById('end-class-wildcat-list');
        if (list && list.parentElement) list.parentElement.insertBefore(this.groupsElement(d.groups), list);
        if (d.winsDay) {
            // Beta B14 (E3): at the top of End class, in its slot under the period row
            const slot = document.getElementById('end-class-wins-slot');
            if (slot) slot.appendChild(this.winsElement(d.wins));
        }
        this.updatePicked();
    },

    groupsElement: function(groups) {
        const root = document.createElement('div');
        root.id = 'end-class-wildcat-groups';
        root.className = 'wildcat-groups';
        const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        const rows = groups.map(g => `
            <label class="wildcat-group">
                <input type="checkbox" class="wildcat-group-checkbox" data-group="${escapeHtml(g.key)}" data-students="${g.students.map(s => s.student.id).join(',')}">
                <span class="wildcat-group__text">
                    <span class="wildcat-group__head"><span class="wildcat-group__what">${escapeHtml(g.what)}</span><span class="badge wildcat-group__count">${plural(g.students.length, 'student', 'students')}</span></span>
                    <span class="wildcat-group__names">${g.students.map(s => `<span class="wildcat-group__name"><span class="wildcat-group__who">${escapeHtml(displayName(s.student))}</span>${s.absent ? '<span class="badge badge--warning wildcat-group__absent">Absent today</span>' : ''}</span>`).join('')}</span>
                </span>
            </label>`).join('');
        root.innerHTML = `
            <h5 class="wildcat-groups__title">Suggested groups</h5>
            <p class="wildcat-groups__hint"><span class="wildcat-groups__kind">Same checkpoint pace</span>: students stuck on the same checkpoint. Tick a group to add its students to the next <span class="wildcat-groups__flex"></span> pick below; nothing is saved until you save it.</p>
            ${groups.length ? `<div class="wildcat-groups__list">${rows}</div>` : '<p class="wildcat-groups__none">No shared sticking point right now.</p>'}`;
        root.querySelector('.wildcat-groups__flex').textContent = this.flexName();
        return root;
    },

    winsElement: function(wins) {
        const card = document.createElement('section');
        card.id = 'end-class-wins-card';
        card.className = 'card wins-card';
        card.setAttribute('aria-labelledby', 'wins-card-title');
        const w = wins[0];
        card.innerHTML = `
            <h4 id="wins-card-title" class="card__title wins-card__title">This week's win</h4>
            ${w ? `<p class="wins-card__name">${escapeHtml(displayName(w.student))}</p>
            <p class="wins-card__what">${escapeHtml(w.skill.name || 'Skill')}: reached ${escapeHtml(this.lineName(w.line))} this week, ${masteryEngine.round1(w.prior)} to ${masteryEngine.round1(w.now)}</p>`
            : '<p class="wins-card__none">No tier jump this week</p>'}`;
        return card;
    },

    // K1: "n students picked" under the Wildcat pick list (the ticks in it now, saved or not)
    updatePicked: function() {
        const line = document.getElementById('end-class-wildcat-count');
        if (!line) return;
        const n = document.querySelectorAll('.wildcat-student-checkbox:checked').length;
        line.textContent = `${n} ${n === 1 ? 'student' : 'students'} picked`;
    },

    // K1: ticking a group ticks its students who were not ticked yet, and remembers them; unticking
    // unticks only those
    toggleGroup: function(box) {
        if (box.checked) {
            const added = [];
            for (const id of String(box.dataset.students || '').split(',').filter(Boolean)) {
                const c = document.querySelector(`.wildcat-student-checkbox[value="${CSS.escape(id)}"]`);
                if (c && !c.checked) { c.checked = true; added.push(id); }
            }
            box.dataset.added = added.join(',');
        } else {
            for (const id of String(box.dataset.added || '').split(',').filter(Boolean)) {
                const c = document.querySelector(`.wildcat-student-checkbox[value="${CSS.escape(id)}"]`);
                if (c) c.checked = false;
            }
            box.dataset.added = '';
        }
        this.updatePicked();
    },

    // ---- K3: the cleanup board ----

    // Counts only, from what End Class's own steps show: tools out this period (checkouts not returned,
    // as "Return Borrowed Tools" lists them) and the stations "Team Station Checkout" lists, clear when
    // marked Good today (stationCheckouts), else not clear (Needs Work or not checked yet).
    boardCounts: async function(period) {
        if (!period) return null;
        const tools = (await db.checkouts.toArray()).filter(c => !c.returnedAt && String(c.period) === String(period)).length;
        const today = getTodayString();
        const teamIds = [...document.querySelectorAll('#end-class-teams-list .end-class-station')].map(r => parseInt(r.dataset.teamId));
        const good = new Set((await db.stationCheckouts.where('date').equals(today).toArray()).filter(s => s.status === 'good').map(s => s.teamId));
        return { tools, stations: teamIds.length, notClear: teamIds.filter(id => !good.has(id)).length };
    },

    boardHtml: function(c) {
        if (!c) return '<p class="cleanup-board__line">Choose a period first.</p>';
        if (c.tools === 0 && c.notClear === 0) return '<p class="cleanup-board__line cleanup-board__clear">All clear</p>';
        return `<p class="cleanup-board__line">Tools still checked out: <span class="cleanup-board__n">${c.tools}</span></p>
            <p class="cleanup-board__line">Stations not clear: <span class="cleanup-board__n">${c.notClear} of ${c.stations}</span></p>`;
    },

    // Opened only by the "Show cleanup board" button's click handler (init below; static check 11)
    showCleanupBoard: async function() {
        const board = document.getElementById('cleanup-board');
        const modal = document.getElementById('modal-end-class');
        if (!board || !modal) return;
        const c = await this.boardCounts(document.getElementById('end-class-period').value);
        document.getElementById('cleanup-board-lines').innerHTML = this.boardHtml(c);
        // End Class steps aside while the projector shows the board; its lists and ticks stay as they are
        modal.classList.add('hidden');
        board.classList.remove('hidden');
        document.getElementById('cleanup-board-close').focus();
    },

    closeCleanupBoard: function() {
        const board = document.getElementById('cleanup-board');
        if (!board || board.classList.contains('hidden')) return;
        board.classList.add('hidden');
        document.getElementById('modal-end-class').classList.remove('hidden');
        const btn = document.getElementById('end-class-cleanup-btn');
        if (btn) btn.focus();
    },

    init: function() {
        document.addEventListener('change', e => {
            const t = e.target;
            if (!(t instanceof HTMLInputElement)) return;
            if (t.classList.contains('wildcat-group-checkbox')) this.toggleGroup(t);
            else if (t.classList.contains('wildcat-student-checkbox')) this.updatePicked();
        });
        const btn = document.getElementById('end-class-cleanup-btn');
        if (btn) btn.addEventListener('click', () => this.showCleanupBoard());
        const close = document.getElementById('cleanup-board-close');
        if (close) close.addEventListener('click', () => this.closeCleanupBoard());
        // Escape on the board returns to End Class. Caught first (capture, on window) and stopped there, so the
        // modals' own Escape (js/init.js) does not then close the End Class it has just returned to.
        window.addEventListener('keydown', e => {
            const board = document.getElementById('cleanup-board');
            if (e.key !== 'Escape' || !board || board.classList.contains('hidden')) return;
            e.preventDefault();
            e.stopPropagation();
            this.closeCleanupBoard();
        }, true);
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => endClassKeepers.init());
else endClassKeepers.init();
