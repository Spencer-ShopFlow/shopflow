// ============================================
// MASTERY ENGINE — plan row 3-06, the amended grading spec
// (§3 config, §4 weighted average, §5 recompute from history, §6 opportunity set,
//  Amendments 4 and 5: two category averages and the two flags)
//
// CALCULATE AND EXPORT ONLY (D6): nothing in this file writes to the database. Scores are
// rebuilt from skillObservations every time; skillLevels is neither read for grades nor written.
// Ids are compared as text, so a record from the other device matches whatever its id type.
// Removed ratings (deletedAt) are skipped. Retired and merged-away skills are skipped.
// The conclusion-question conversion (§7, spec tests 10–11) is s840: conclusionProposals() below,
// still calculate-only; the grading tab writes what she saves.
// Amendment 6 (s820, Beta B26, her yes D-050 A): a class with a course set (mastery-config-{classId}.course,
// 'E1'-'E4') grades its course's list (GRADED_SKILLS below): (a) the 11 Professional Practice skills never
// open and never count as an unrated Beginning; each counts for a student from that student's first rating
// on it in the active school year, and only that year's ratings replay; (c) a due activity or checkpoint
// opens a technical skill only when it is on the course's list for the school year. Rule (d), a holistic
// rating's target, reads the same switch (courseOf) in pages.activityDetail.professionalPracticeSkillsFor.
// A class with no course set behaves exactly as before.
// ============================================

const MASTERY_DEFAULTS = {
    levelValues: { beginning: 50, developing: 70, proficient: 85, advanced: 100 },
    weights: { up: 0.65, down: 0.40 },
    unassessedPolicy: 'countAsBeginning',   // §6: opportunity with no evidence counts as Beginning
    mcq: { minQuestions: 2, levelCap: 'proficient' },   // §7, for 5-13
    professionalCategories: ['Professional'],           // Amendment 4: the rest are technical
    minProfessionalSkills: 4,                           // Amendment 5b
    // Skills in every class's opportunity set all year (§6). Amendment 6 does not use this slot: under its
    // rule (a) a Professional Practice skill is never open, it enters only through a student's own rating.
    alwaysOpenSkillIds: []
    // Amendment 6 (step 1): course ('E1'-'E4') and gradedListYear ('2026-2027'), both none by default (mergeConfig)
};

// Amendment 6 (step 2; ShopFlow_Grading_Spec_Amendment6_v1.md, rule (a) and section 4): each course's graded
// list, by stored library name, matched by name ignoring capitals only, at compute time (no ids cross devices).
// The technical names are the course's ● and ◎ skills; every course also grades the 11 Professional Practice
// skills. An entry with `years` is graded only in those school years. E1's Subtractive Manufacturing (CNC
// Milling) is listed and never opens this year (no E1 activity teaches it). Blueprint Reading stays ○ in E3.
const GRADED_COURSES = ['E1', 'E2', 'E3', 'E4'];
const GRADED_SKILLS = {
    professional: ['Teamwork & Collaboration', 'Punctuality & Time Management', 'Personal Responsibility & Accountability', 'Written Communication',
        'Following Classroom Norms & Expectations', 'Project Management', 'Presentation & Oral Communication', 'Career Readiness & Planning',
        'Professional Ethics & Law', 'Critical Thinking & Resilience', 'Digital Workplace Skills'],
    // E1 (175006), 20
    E1: ['Problem Definition & Research', 'Concept Generation & Selection', 'Prototyping, Testing & Iteration', 'Design Analysis: Failure Modes & Life Cycle',
        'Design Documentation', 'Technical Sketching & Visualization', '3D Solid Modeling (CAD)', 'CAD Assemblies & Motion', 'Technical Drawings & Views',
        'Dimensioning & Tolerancing', 'Reverse Engineering', 'Blueprint Reading', 'Schematic Reading', 'Material Selection & Properties',
        'Forces, Stress & Simulation', 'Manufacturing Processes', 'Additive Manufacturing (3D Printing)', 'Subtractive Manufacturing (CNC Milling)',
        'Precision Measurement', 'Shop & Electrical Safety'],
    // E2 (175002), 20 (the last five are ◎)
    E2: ['Problem Definition & Research', 'Concept Generation & Selection', 'Technical Sketching & Visualization', 'Dimensioning & Tolerancing',
        'Blueprint Reading', 'Schematic Reading', 'Material Selection & Properties', 'Forces, Stress & Simulation', 'Manufacturing Processes',
        'Precision Measurement', 'Units & Technical Math', 'Physics of Engineering', 'Electrical Theory & Circuits', 'Motors & Mechanical Drives',
        'Fluid Power: Hydraulics, Pneumatics & Pumps', 'Prototyping, Testing & Iteration', 'Design Documentation', 'Technical Drawings & Views',
        'Shop & Electrical Safety', 'Systems Thinking'],
    // E3 (175004), 17 in 2026-27, 16 from 2027-28 (rule (b): the last eight are ◎, its untested skills)
    E3: ['Schematic Reading', 'Electrical Theory & Circuits', 'Wiring, Connections & Power', 'Robot Systems & Applications', 'Robot Programming & Operation',
        'Robot Troubleshooting', 'End-of-Arm Tooling', 'Automation & PLC Fundamentals', 'Shop & Electrical Safety', '3D Solid Modeling (CAD)',
        'Production Planning & Scheduling', 'Subtractive Manufacturing (CNC Milling)', 'Precision Measurement', 'Design Documentation', 'Systems Thinking',
        'CNC Programming & CAM', { name: 'Units & Technical Math', years: ['2026-2027'] }],
    // E4 (175001), 17 (the last is ◎)
    E4: ['Problem Definition & Research', 'Concept Generation & Selection', 'Prototyping, Testing & Iteration', 'Design Analysis: Failure Modes & Life Cycle',
        'Design Documentation', 'Technical Sketching & Visualization', '3D Solid Modeling (CAD)', 'Technical Drawings & Views', 'Dimensioning & Tolerancing',
        'Blueprint Reading', 'Schematic Reading', 'Material Selection & Properties', 'Forces, Stress & Simulation', 'Manufacturing Processes',
        'Production Planning & Scheduling', 'Precision Measurement', 'Drone Operation & Airspace']
};

const masteryEngine = {
    LEVEL_KEYS: { Beginning: 'beginning', Developing: 'developing', Proficient: 'proficient', Advanced: 'advanced' },
    LEVEL_NAMES: { beginning: 'Beginning', developing: 'Developing', proficient: 'Proficient', advanced: 'Advanced' },

    // ── §3: per-class config. Stored as the setting mastery-config-{classId}; anything missing
    //    takes the spec's default. Nothing is hardcoded outside MASTERY_DEFAULTS. ──
    mergeConfig: function(value) {
        const v = (value && typeof value === 'object') ? value : {};
        const pick = (obj, key) => (obj && typeof obj[key] === 'object' && obj[key] !== null ? obj[key] : {});
        return {
            ...MASTERY_DEFAULTS, ...v,
            levelValues: { ...MASTERY_DEFAULTS.levelValues, ...pick(v, 'levelValues') },
            weights: { ...MASTERY_DEFAULTS.weights, ...pick(v, 'weights') },
            mcq: { ...MASTERY_DEFAULTS.mcq, ...pick(v, 'mcq') },
            professionalCategories: Array.isArray(v.professionalCategories) ? v.professionalCategories : MASTERY_DEFAULTS.professionalCategories,
            alwaysOpenSkillIds: Array.isArray(v.alwaysOpenSkillIds) ? v.alwaysOpenSkillIds : MASTERY_DEFAULTS.alwaysOpenSkillIds,
            // Amendment 6 (step 1): none unless set (undefined, so a class with no course gives the same result as before)
            course: GRADED_COURSES.includes(v.course) ? v.course : undefined,
            gradedListYear: typeof v.gradedListYear === 'string' && v.gradedListYear ? v.gradedListYear : undefined
        };
    },

    // ── Amendment 6 ──
    GRADED_SKILLS,
    COURSES: GRADED_COURSES,

    // THE ONE SWITCH for Amendment 6: the class's course, or null when none is set. Rules (a) and (c) in compute()
    // and rule (d) in professionalPracticeSkillsFor both read it, so one cannot apply without the other (rule (f)).
    courseOf: function(cfg) {
        return cfg && GRADED_COURSES.includes(cfg.course) ? cfg.course : null;
    },

    // Library names are matched ignoring capitals only (step 2)
    nameKey: function(name) { return String(name == null ? '' : name).toLowerCase(); },

    // The school year a time belongs to, by the device's local date: Aug 1 of the first year up to, not
    // including, Aug 1 of the next (getActiveSchoolYear's fallback boundary). 'YYYY-MM-DD' is a local date.
    // '2026-2027', or null when the time can't be read.
    schoolYearOf: function(t) {
        const s = String(t == null ? '' : t);
        if (!s) return null;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
        if (isNaN(d.getTime())) return null;
        const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
        return `${y}-${y + 1}`;
    },

    // A course's graded names for a school year: { technical, professional }, or null for no course.
    // With no school year, an entry limited to some years is left out (the list then reads as stale).
    gradedListFor: function(course, schoolYear) {
        if (!GRADED_COURSES.includes(course)) return null;
        const technical = GRADED_SKILLS[course]
            .filter(e => typeof e === 'string' || (!!schoolYear && Array.isArray(e.years) && e.years.includes(schoolYear)))
            .map(e => (typeof e === 'string' ? e : e.name));
        return { technical, professional: GRADED_SKILLS.professional.slice() };
    },

    // The course's list matched to the visible library (skillById: id → skill): the technical ids, the 11
    // Professional Practice ids, and the flag (e) "List needs a look": names no visible skill has, and whether
    // the list was set for a school year other than this one.
    gradedListCheck: function(course, cfg, schoolYear, skillById) {
        const g = this.gradedListFor(course, schoolYear);
        const byName = new Map();
        for (const s of skillById.values()) {
            const k = this.nameKey(s.name);
            if (!byName.has(k)) byName.set(k, []);
            byName.get(k).push(String(s.id));
        }
        const ids = names => { const out = new Set(); for (const n of names) for (const id of (byName.get(this.nameKey(n)) || [])) out.add(id); return out; };
        return {
            technicalSkills: ids(g.technical),
            professionalSkills: ids(g.professional),
            unknownNames: [...g.technical, ...g.professional].filter(n => !byName.has(this.nameKey(n))),
            staleYear: !schoolYear || cfg.gradedListYear !== schoolYear
        };
    },

    configFor: async function(classId) {
        const row = await db.settings.get('mastery-config-' + classId);
        return this.mergeConfig(row && row.value);
    },

    // ── §4: one observation applied to the running score ──
    valueOf: function(rating, cfg) {
        const key = this.LEVEL_KEYS[rating];
        return key ? cfg.levelValues[key] : null;
    },

    clamp: function(x, cfg) {
        return Math.min(cfg.levelValues.advanced, Math.max(cfg.levelValues.beginning, x));
    },

    // The time an observation counts from: observedAt (a back-dated correction), else createdAt
    observedTime: function(o) { return String(o.observedAt || o.createdAt || o.updatedAt || ''); },

    // §5 ordering: by observedAt, ties by createdAt (then id, so the order is always the same)
    ordered: function(observations) {
        return observations
            .filter(o => o && !o.deletedAt && this.LEVEL_KEYS[o.rating])
            .slice()
            .sort((a, b) => this.observedTime(a).localeCompare(this.observedTime(b))
                || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
                || String(a.id ?? '').localeCompare(String(b.id ?? ''), undefined, { numeric: true }));
    },

    // §5: replay one student's observations on one skill from nothing. Full precision throughout;
    // `score` is rounded to one decimal for storage and display, `raw` is what averages use.
    // mode 'current-best' keeps the highest value instead (the class's other skills mode).
    scoreHistory: function(observations, cfg, mode) {
        const steps = [];
        let raw = null;
        for (const o of this.ordered(observations)) {
            const value = this.valueOf(o.rating, cfg);
            let direction;
            if (raw === null) { raw = value; direction = 'first'; }
            else if (mode === 'current-best') { direction = value > raw ? 'up' : 'kept'; raw = Math.max(raw, value); }
            else {
                const w = value >= raw ? cfg.weights.up : cfg.weights.down;
                direction = value >= raw ? 'up' : 'down';
                raw = (w * value) + ((1 - w) * raw);
            }
            raw = this.clamp(raw, cfg);
            steps.push({ id: o.id, at: this.observedTime(o), rating: o.rating, value, direction, score: this.round1(raw) });
        }
        return { raw, score: raw === null ? null : this.round1(raw), level: raw === null ? null : this.levelFor(raw, cfg), steps };
    },

    round1: function(x) { return Math.round(x * 10) / 10; },
    round2: function(x) { return Math.round(x * 100) / 100; },

    // The level a score shows as: the nearest level value (ties go up), so 80.3 is Proficient (§10)
    levelFor: function(score, cfg) {
        let best = null;
        for (const key of ['beginning', 'developing', 'proficient', 'advanced']) {
            const d = Math.abs(score - cfg.levelValues[key]);
            if (best === null || d <= best.d) best = { key, d };
        }
        return this.LEVEL_NAMES[best.key];
    },

    isProfessional: function(skill, cfg) {
        return !!skill && cfg.professionalCategories.includes(skill.category);
    },

    // ── §6: the skills an activity or checkpoint puts in the opportunity set ──
    // A skill enters for the whole class when an activity listing it (skillsAssessed, or a live
    // activity link) passes its due date (endDate), or a checkpoint listing it (skillsAssessable)
    // passes its own date (suggestedDate, else the activity's endDate). "Passes" = before today.
    activitySkillIds: function(snap, activity) {
        const ids = new Set();
        for (const e of (Array.isArray(activity.skillsAssessed) ? activity.skillsAssessed : [])) if (e && e.skillId != null) ids.add(String(e.skillId));
        for (const l of snap.activitySkills) if (!l.deletedAt && String(l.activityId) === String(activity.id)) ids.add(String(l.skillId));
        return ids;
    },

    // compute(snap, classId, { today, config, mode, overrides, schoolYear }) — pure: the same snapshot gives the
    // same result. snap: { skills, skillObservations, activities, activitySkills, checkpoints,
    // studentIds (the class's students) }. overrides (setting mastery-opportunity-{classId}):
    // { open: [skillIds], closed: [skillIds], students: { [studentId]: { open: [], closed: [] } } }.
    // schoolYear (Amendment 6): the active school year ('2026-2027'); recomputeAll and every direct caller pass
    // getActiveSchoolYear(). Without it, a course's list reads as stale and rule (a) uses the year holding today.
    compute: function(snap, classId, opts) {
        const cfg = opts.config || this.mergeConfig(null);
        const mode = opts.mode || 'weighted-average';
        const today = opts.today;
        const ov = opts.overrides || {};
        const S = x => String(x);
        const course = this.courseOf(cfg);   // Amendment 6 applies only when a course is set
        const schoolYear = opts.schoolYear || null;
        const ppYear = schoolYear || this.schoolYearOf(today);
        if (mode !== 'weighted-average' && mode !== 'current-best') {
            return { classId, mode: 'off', off: true, config: cfg, today, opportunity: [], students: [], flags: { professionalFloor: null, missingProfessional: [] } };
        }

        const skillById = new Map(snap.skills.filter(s => !isSkillHidden(s)).map(s => [S(s.id), s]));
        const activities = snap.activities.filter(a => !a.deletedAt && S(a.classId) === S(classId));
        const due = date => !!date && String(date) < today;
        // Amendment 6 (c): with a course, a due activity or checkpoint opens only a skill on the course's list
        const list = course ? this.gradedListCheck(course, cfg, schoolYear, skillById) : null;
        const onList = id => !list || list.technicalSkills.has(S(id));
        const isPP = id => !!course && this.isProfessional(skillById.get(S(id)), cfg);

        // The class's opportunity set
        const classOpen = new Set();
        const dueActivities = [];
        for (const a of activities) {
            if (due(a.endDate)) {
                dueActivities.push(a);
                for (const id of this.activitySkillIds(snap, a)) if (onList(id)) classOpen.add(id);
            }
        }
        const actById = new Map(activities.map(a => [S(a.id), a]));
        for (const c of snap.checkpoints) {
            const a = actById.get(S(c.activityId));
            if (!a || c.deletedAt) continue;
            if (due(c.suggestedDate || a.endDate)) for (const id of (c.skillsAssessable || [])) if (onList(id)) classOpen.add(S(id));
        }
        for (const id of cfg.alwaysOpenSkillIds) classOpen.add(S(id));   // manual opens still win over (c)
        for (const id of (ov.open || [])) classOpen.add(S(id));
        // Amendment 6 (a): no Professional Practice skill is ever open in a course class
        for (const id of [...classOpen]) if (isPP(id)) classOpen.delete(id);
        for (const id of (ov.closed || [])) classOpen.delete(S(id));
        for (const id of [...classOpen]) if (!skillById.has(id)) classOpen.delete(id);   // hidden or unknown

        // Each student's observations, by skill (live ratings on live skills only)
        const students = snap.studentIds.map(S);
        const inClass = new Set(students);
        const obsBy = new Map();   // "student|skill" → observations
        for (const o of snap.skillObservations) {
            if (o.deletedAt || !inClass.has(S(o.studentId)) || !skillById.has(S(o.skillId))) continue;
            // Amendment 6 (a): a Professional Practice skill counts and replays only the active school year's ratings
            if (isPP(o.skillId) && this.schoolYearOf(this.observedTime(o)) !== ppYear) continue;
            const k = S(o.studentId) + '|' + S(o.skillId);
            if (!obsBy.has(k)) obsBy.set(k, []);
            obsBy.get(k).push(o);
        }

        const out = [];
        for (const sid of students) {
            const so = (ov.students && ov.students[sid]) || {};
            const closed = new Set([...(ov.closed || []), ...(so.closed || [])].map(S));
            const set = new Set(classOpen);
            for (const id of (so.open || [])) if (skillById.has(S(id)) && !isPP(id)) set.add(S(id));   // (a): not for a PP skill
            for (const [k] of obsBy) { const [st, sk] = k.split('|'); if (st === sid) set.add(sk); }   // assessed skills count (§6)
            for (const id of closed) set.delete(id);
            const cats = { technical: [], professional: [] };
            for (const skillId of [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
                const skill = skillById.get(skillId);
                const h = this.scoreHistory(obsBy.get(sid + '|' + skillId) || [], cfg, mode);
                let raw = h.raw, assessed = true;
                if (raw === null) {
                    assessed = false;
                    if (cfg.unassessedPolicy !== 'countAsBeginning') continue;   // any other policy: left out
                    raw = cfg.levelValues.beginning;
                }
                cats[this.isProfessional(skill, cfg) ? 'professional' : 'technical'].push({
                    skillId, name: skill.name, raw, score: this.round1(raw), level: this.levelFor(raw, cfg), assessed, steps: h.steps
                });
            }
            const mean = list => list.length ? list.reduce((s, x) => s + x.raw, 0) / list.length : null;
            const cat = list => { const m = mean(list); return { mean: m, grade: m === null ? null : this.round2(m), count: list.length, skills: list }; };
            out.push({ studentId: sid, technical: cat(cats.technical), professional: cat(cats.professional) });
        }

        // Amendment 5b: fewer than the minimum professional skills in the class's opportunity set. With a course
        // (Amendment 6 (e)) it is checked per student instead: students whose professional mean rests on 1 to min - 1 skills.
        let professionalFloor;
        if (course) {
            const n = out.filter(st => st.professional.count >= 1 && st.professional.count < cfg.minProfessionalSkills).length;
            professionalFloor = { perStudent: true, count: n, min: cfg.minProfessionalSkills, flagged: n > 0 };
        } else {
            const profOpen = [...classOpen].filter(id => this.isProfessional(skillById.get(id), cfg));
            professionalFloor = { count: profOpen.length, min: cfg.minProfessionalSkills, flagged: profOpen.length < cfg.minProfessionalSkills };
        }

        // Amendment 5c: a due activity with a professional skill that a student has no rating for on it
        const missingProfessional = [];
        for (const a of dueActivities.slice().sort((x, y) => S(x.id).localeCompare(S(y.id), undefined, { numeric: true }))) {
            for (const skillId of this.activitySkillIds(snap, a)) {
                const skill = skillById.get(skillId);
                if (!this.isProfessional(skill, cfg)) continue;
                const missing = [];
                for (const sid of students) {
                    const so = (ov.students && ov.students[sid]) || {};
                    if ((ov.closed || []).map(S).includes(skillId) || (so.closed || []).map(S).includes(skillId)) continue;
                    const rated = (obsBy.get(sid + '|' + skillId) || []).some(o => S(o.activityId) === S(a.id));
                    if (!rated) missing.push(sid);
                }
                if (missing.length) missingProfessional.push({ activityId: S(a.id), skillId, missing: missing.length, studentIds: missing });
            }
        }

        const flags = { professionalFloor, missingProfessional };
        if (course) {
            // Amendment 6 (e): counts and names of skills only
            flags.noProfessionalMark = { students: out.filter(st => st.professional.count === 0).length };
            flags.gradedList = { unknownNames: list.unknownNames, staleYear: list.staleYear };
        } else {
            flags.courseNotSet = true;   // a skills-graded class with no course: Amendment 6 is not applied
        }
        return { classId: S(classId), mode, config: cfg, today, opportunity: [...classOpen], students: out, flags };
    },

    // ── §7 (s840): conclusion questions → suggested skill observations. Pure: writes nothing. ──
    // The questions are the activity's assessmentQuestions (template §9.1); each may carry a `skill`
    // tag, a library skill name (Amendment 3; template §9.2). A student's answers are the Form's
    // (submission.formResponses.answers), matched to a question by its text (case and spaces ignored).
    // Spec §7's bands: 80% or more = Proficient, 40-79% = Developing, under 40% = Beginning; then the
    // cap (mcq.levelCap, default Proficient: multiple choice never gives Advanced). A skill with fewer
    // than mcq.minQuestions (default 2) tagged questions is shown, not rated.
    MCQ_BANDS: [{ min: 80, level: 'Proficient' }, { min: 40, level: 'Developing' }, { min: 0, level: 'Beginning' }],

    // Text compared for matching (R6): Unicode NFKC (so µ and μ agree), curly quotes and primes made straight,
    // dashes and the minus sign made "-", "…" made "...", then lowercase, spaces collapsed, trimmed. Kept local on
    // purpose (#137's libraryKey in utils.js does the same job for library names; this must not wait on its merge).
    normText: function(t) {
        return String(t == null ? '' : t).normalize('NFKC')
            .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
            .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
            .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
            .replace(/\u2026/g, '...')
            .toLowerCase().replace(/\s+/g, ' ').trim();
    },

    // The levels a conclusion-question rating may have under the cap, lowest first
    mcqLevels: function(cfg) {
        const order = ['beginning', 'developing', 'proficient', 'advanced'];
        const cap = order.indexOf(String((cfg.mcq && cfg.mcq.levelCap) || 'proficient').toLowerCase());
        return order.slice(0, (cap >= 0 ? cap : 2) + 1).map(k => this.LEVEL_NAMES[k]);
    },

    mcqLevel: function(pct, cfg) {
        const band = this.MCQ_BANDS.find(b => pct >= b.min).level;
        const allowed = this.mcqLevels(cfg);
        return allowed.includes(band) ? band : allowed[allowed.length - 1];
    },

    // true / false, or null when it can't be told. A scored quiz answer: full marks = right. Otherwise
    // the answer is checked against the guide's options (or their letters): the correct one = right, another
    // one = wrong, a blank answer = wrong. An answer that matches no option and isn't a letter A-D can't be
    // marked (null: a reworded option on the Form is not the student's mistake; R6).
    mcqAnswerCorrect: function(q, a) {
        if (a.maxPoints != null && Number(a.maxPoints) > 0 && a.score != null && a.score !== '') return Number(a.score) >= Number(a.maxPoints);
        const letter = String(q.correctAnswer || '').trim().toUpperCase();
        if (!/^[A-D]$/.test(letter)) return null;
        const ans = this.normText(a.answer);
        if (!ans) return false;
        if (ans === this.normText(q['option' + letter]) || ans === letter.toLowerCase()) return true;
        if (/^[a-d]$/.test(ans)) return false;
        return ['A', 'B', 'C', 'D'].some(L => ans === this.normText(q['option' + L])) ? false : null;
    },

    // → { skills: [{ skillId, skillName, asked, correct, pct, level (null when not rated), reason ('too-few'|null) }],
    //     untagged, unknownSkills (tags naming no visible skill), notInForm (tagged questions with no answer
    //     of the same text), unscorable (answers that can't be marked), ambiguous (tagged questions whose wording
    //     appears more than once in the guide or in the Form: not matched, R6) }
    conclusionProposals: function(activity, formResponses, skills, cfg) {
        const out = { skills: [], untagged: 0, unknownSkills: [], notInForm: 0, unscorable: 0, ambiguous: 0 };
        const questions = Array.isArray(activity && activity.assessmentQuestions) ? activity.assessmentQuestions : [];
        const answers = (formResponses && Array.isArray(formResponses.answers)) ? formResponses.answers : [];
        const countBy = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (k) m.set(k, (m.get(k) || 0) + 1); } return m; };
        const guideCount = countBy(questions, q => (q && typeof q === 'object') ? this.normText(q.question) : '');
        const formCount = countBy(answers, a => this.normText(a && a.question));
        const byText = new Map();
        for (const a of answers) { const k = this.normText(a && a.question); if (k && !byText.has(k)) byText.set(k, a); }
        const visible = new Map((skills || []).filter(s => !isSkillHidden(s) && typeof s.name === 'string').map(s => [this.normText(s.name), s]));
        const groups = new Map();
        for (const q of questions) {
            if (!q || typeof q !== 'object') continue;
            const tag = typeof q.skill === 'string' ? q.skill.trim() : '';
            if (!tag) { out.untagged++; continue; }
            const skill = visible.get(this.normText(tag));
            if (!skill) { if (!out.unknownSkills.includes(tag)) out.unknownSkills.push(tag); continue; }
            const stem = this.normText(q.question);
            if ((guideCount.get(stem) || 0) > 1 || (formCount.get(stem) || 0) > 1) { out.ambiguous++; continue; }
            const a = byText.get(stem);
            if (!a) { out.notInForm++; continue; }
            const right = this.mcqAnswerCorrect(q, a);
            if (right === null) { out.unscorable++; continue; }
            const key = String(skill.id);
            if (!groups.has(key)) groups.set(key, { skillId: skill.id, skillName: skill.name, asked: 0, correct: 0 });
            const g = groups.get(key);
            g.asked++;
            if (right) g.correct++;
        }
        const min = Math.max(1, Number(cfg.mcq && cfg.mcq.minQuestions) || 2);
        for (const g of groups.values()) {
            const pct = 100 * g.correct / g.asked;
            g.pct = Math.round(pct);
            g.level = g.asked < min ? null : this.mcqLevel(pct, cfg);
            g.reason = g.asked < min ? 'too-few' : null;
            out.skills.push(g);
        }
        out.skills.sort((x, y) => String(x.skillName).localeCompare(String(y.skillName)));
        return out;
    },

    // ── Reading the database (still writes nothing) ──
    // The class's students: active and not deleted, enrolled this school year in a period mapped
    // to the class; if the class has no mapped periods, the students whose classId is the class.
    classStudentIds: async function(classId) {
        const S = x => String(x);
        const activeYear = await getActiveSchoolYear();
        const mapRow = await db.settings.get('period-year-map');
        const map = (mapRow && mapRow.value) || {};
        const periods = Object.entries(map).filter(([p, c]) => p !== 'wildcat' && S(c) === S(classId)).map(([p]) => S(p));   // Beta I645 (i645): Wildcat is not a class period
        const students = (await db.students.toArray()).filter(s => !s.deletedAt && (s.status || 'active') !== 'archived');
        if (!periods.length) return students.filter(s => S(s.classId) === S(classId)).map(s => s.id);
        const enrolled = new Set((await db.enrollments.toArray())
            .filter(e => !e.deletedAt && periods.includes(S(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
            .map(e => S(e.studentId)));
        return students.filter(s => enrolled.has(S(s.id))).map(s => s.id);
    },

    snapshot: async function(classId) {
        return {
            skills: await db.skills.toArray(),
            skillObservations: await db.skillObservations.toArray(),
            activities: await db.activities.toArray(),
            activitySkills: await db.activitySkills.toArray(),
            checkpoints: await db.checkpoints.toArray(),
            studentIds: await this.classStudentIds(classId)
        };
    },

    overridesFor: async function(classId) {
        const row = await db.settings.get('mastery-opportunity-' + classId);
        return (row && row.value && typeof row.value === 'object') ? row.value : {};
    },

    // §5: the whole class, rebuilt from history (spec name). Returns compute()'s result.
    recomputeAll: async function(classId, today) {
        const [snap, config, mode, overrides, schoolYear] = await Promise.all([
            this.snapshot(classId), this.configFor(classId), getClassMasteryMode(classId), this.overridesFor(classId), getActiveSchoolYear()
        ]);
        return this.compute(snap, classId, { today: today || getTodayString(), config, mode, overrides, schoolYear });
    },

    // §5: one student's score on one skill, rebuilt from history (spec name). Uses the class's config.
    recomputeSkillScore: async function(studentId, skillId, classId) {
        const [config, mode] = await Promise.all([this.configFor(classId), getClassMasteryMode(classId)]);
        const obs = (await db.skillObservations.toArray()).filter(o => String(o.studentId) === String(studentId) && String(o.skillId) === String(skillId));
        return this.scoreHistory(obs, config, mode === 'current-best' ? 'current-best' : 'weighted-average');
    }
};
