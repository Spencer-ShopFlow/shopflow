// ----------------------------------------
// STUDENT SKILLS SUMMARY (i399, R5, roadmap s950): the numbers behind the teacher's Skills tab
// Pure: no DOM, no database, no network. Reads only the grading engine's own result
// (masteryEngine.compute / recomputeAll) and calls masteryEngine.scoreHistory to try a rating
// without saving it. Nothing here writes, and nothing here makes a combined grade (Amendment 4:
// Progressbook applies the 70/30; the screen shows the two category numbers only).
// ----------------------------------------
const skillsSummary = {
    CATEGORY_LABELS: { technical: 'Engineering skills', professional: 'Professional practice' },
    CATEGORY_SHARE: { technical: '70%', professional: '30%' },
    LEVEL_LETTER: { Beginning: 'B', Developing: 'D', Proficient: 'P', Advanced: 'A' },
    LEVEL_ORDER: ['Beginning', 'Developing', 'Proficient', 'Advanced'],

    // The engine's entry for one student in a compute() result, or null
    entryFor: function(result, studentId) {
        if (!result || !Array.isArray(result.students)) return null;
        return result.students.find(s => String(s.studentId) === String(studentId)) || null;
    },

    // A category's big number: the engine's own average, as a whole number (null when the category is empty)
    average: function(cat) {
        return cat && cat.grade != null ? Math.round(cat.grade) : null;
    },

    // B08 (R5 gap 5, META Dec 15): the one rounding rule for a category mark wherever it is shown: the
    // Skills tab, the summary and the printed progress report all show the same whole number.
    // (The Progressbook CSV export keeps its own two-decimal mark; it is not a screen.)
    shownMark: function(grade) {
        return grade == null ? '' : String(Math.round(grade));
    },

    // From the history only: the latest score above the one before it is rising, below is slipping,
    // equal is steady; one rating is new; none is null
    trendOf: function(steps) {
        const s = Array.isArray(steps) ? steps : [];
        if (!s.length) return null;
        if (s.length === 1) return 'new';
        const last = s[s.length - 1].score, prev = s[s.length - 2].score;
        return last > prev ? 'rising' : (last < prev ? 'slipping' : 'steady');
    },

    // "D → P → P · rising"; '' when there are no ratings
    historyText: function(steps) {
        const s = Array.isArray(steps) ? steps : [];
        if (!s.length) return '';
        return s.map(x => this.LEVEL_LETTER[x.rating] || '?').join(' → ') + ' · ' + this.trendOf(s);
    },

    byName: function(a, b) {
        return String(a.name || '').localeCompare(String(b.name || '')) || String(a.skillId).localeCompare(String(b.skillId), undefined, { numeric: true });
    },

    // The table rows for one category: skill, level, whole-number score, history; a skill in the
    // opportunity set with no evidence is "Not shown yet" at the Beginning value (spec §6)
    rows: function(cat) {
        return ((cat && cat.skills) || []).slice().sort((a, b) => this.byName(a, b)).map(s => ({
            skillId: String(s.skillId), name: s.name || '', assessed: !!s.assessed,
            level: s.assessed ? s.level : null, score: Math.round(s.raw), exact: s.score,
            history: s.assessed ? this.historyText(s.steps) : '',
            stepScores: (s.steps || []).map(x => x.score)
        }));
    },

    // R5-3 (her keeper): the summary sentences. PLACEHOLDER wording: META sets the final words (her
    // staging-look answer) by editing these lines and nothing else. {first} is "first" for a skill not
    // shown yet and "next" for one with ratings.
    SUMMARY_TEMPLATES: {   // PLACEHOLDER
        evidence: '{n} of {N} skills in the opportunity set have evidence so far.',
        averages: 'Engineering skills average {E}. Professional practice averages {P}.',
        rising: 'Rising: {skills}.',
        slipping: 'Slipping: {skills}.',
        notShown: 'Not shown yet, so counting as Beginning: {skills}.',
        fastest: 'Fastest way up: a {first} Proficient in {skill} would raise {category} from {a} to {b}.',
        noSkills: 'No skills in the opportunity set yet.',
        noAverage: 'none yet',
        andMore: ' and {k} more'
    },

    _fill: function(template, values) {
        return String(template).replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k]) : m));
    },

    // R5-3: one student's summary, built by plain code from the engine's entry (entryFor) and the
    // fastestWayUp result. Pure: no DOM, no database, no network, no dates, no stored text, no AI.
    // Templates in order; skills A-Z by name, then id; whole numbers; no student name anywhere.
    sentences: function(entry, fastest) {
        const T = this.SUMMARY_TEMPLATES;
        const all = entry ? [...((entry.technical && entry.technical.skills) || []), ...((entry.professional && entry.professional.skills) || [])] : [];
        if (!all.length) return [T.noSkills];
        const sorted = all.slice().sort((a, b) => this.byName(a, b));
        const names = list => list.map(s => s.name || '').join(', ');
        const out = [];
        out.push(this._fill(T.evidence, { n: all.filter(s => s.assessed).length, N: all.length }));
        const avg = key => { const v = this.average(entry[key]); return v == null ? T.noAverage : v; };
        out.push(this._fill(T.averages, { E: avg('technical'), P: avg('professional') }));
        const rising = sorted.filter(s => s.assessed && this.trendOf(s.steps) === 'rising').slice(0, 2);
        if (rising.length) out.push(this._fill(T.rising, { skills: names(rising) }));
        const slipping = sorted.filter(s => s.assessed && this.trendOf(s.steps) === 'slipping').slice(0, 2);
        if (slipping.length) out.push(this._fill(T.slipping, { skills: names(slipping) }));
        const unshown = sorted.filter(s => !s.assessed);
        if (unshown.length) {
            const more = unshown.length > 3 ? this._fill(T.andMore, { k: unshown.length - 3 }) : '';
            out.push(this._fill(T.notShown, { skills: names(unshown.slice(0, 3)) + more }));
        }
        const f = (fastest || [])[0];
        if (f) out.push(this._fill(T.fastest, { first: f.first ? 'first' : 'next', skill: f.name, category: f.categoryLabel, a: f.from, b: f.to }));
        return out;
    },

    // The sentences for one student from a compute() result (the screen and the report both call this)
    summaryFor: function(result, studentId) {
        if (!result) return [];
        const entry = this.entryFor(result, studentId);
        return this.sentences(entry, this.fastestWayUp(entry, result.config, result.mode, 2));
    },

    // R5-2 (spec §12, "what would move this most"): the skills whose next Proficient would raise a
    // category average the most. Only skills below Proficient are candidates. The new score comes from
    // masteryEngine.scoreHistory replaying the skill's own ratings plus one Proficient (not saved).
    // Best `limit` across both categories: higher gain first, then skill name A-Z, then skill id.
    fastestWayUp: function(entry, config, mode, limit) {
        if (!entry) return [];
        const cfg = config || masteryEngine.mergeConfig(null);
        const histMode = mode === 'current-best' ? 'current-best' : 'weighted-average';
        const profIndex = this.LEVEL_ORDER.indexOf('Proficient');
        const out = [];
        for (const key of ['technical', 'professional']) {
            const cat = entry[key];
            const list = (cat && cat.skills) || [];
            if (!list.length) continue;
            const sum = list.reduce((t, s) => t + s.raw, 0);
            const before = sum / list.length;
            for (const s of list) {
                if (s.assessed && this.LEVEL_ORDER.indexOf(s.level) >= profIndex) continue;
                // The skill's ratings in their engine order, then one more Proficient after them
                const obs = (s.steps || []).map((x, i) => ({ id: 'r5-' + i, rating: x.rating, observedAt: String(i).padStart(6, '0') }));
                obs.push({ id: 'r5-next', rating: 'Proficient', observedAt: String(obs.length).padStart(6, '0') });
                const next = masteryEngine.scoreHistory(obs, cfg, histMode).raw;
                const after = (sum - s.raw + next) / list.length;
                if (!(after > before)) continue;
                out.push({
                    skillId: String(s.skillId), name: s.name || '', category: key, categoryLabel: this.CATEGORY_LABELS[key],
                    first: !s.assessed, from: Math.round(before), to: Math.round(after), gain: after - before,
                    skillFrom: s.raw, skillTo: next
                });
            }
        }
        out.sort((a, b) => (b.gain - a.gain) || this.byName(a, b));
        return out.slice(0, limit == null ? 2 : limit);
    }
};
