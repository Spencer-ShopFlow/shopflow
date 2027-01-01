// ============================================
// UTILITY FUNCTIONS
// ============================================

async function getActiveSchoolYear() {
    // First check if there's a manually selected active year
    const activeYearSetting = await db.settings.get('active-school-year');
    if (activeYearSetting?.value) return activeYearSetting.value;

    // Otherwise derive from school-year start date
    const schoolYearSetting = await db.settings.get('school-year');
    if (schoolYearSetting?.value?.start) {
        const startYear = new Date(schoolYearSetting.value.start).getFullYear();
        return `${startYear}-${startYear + 1}`;
    }

    // Fallback: derive from current date (school year starts in August)
    const now = new Date();
    const year = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
    return `${year}-${year + 1}`;
}

// 3-16 (DL8): a save or delete that writes several tables runs in one Dexie read-write transaction:
// all of it is saved, or (on any error) none of it. The activity log (logAction) is always included.
// fn may only wait on database work: no webhook calls, timers or other promises inside it.
async function saveTogether(tableNames, fn) {
    const tables = [...new Set([...tableNames, 'activityLog'])].map(n => db.table(n));
    return db.transaction('rw', tables, fn);
}

// 3-16: a save that fails after a Classroom assignment was created for it would lose the link (the
// transaction undoes the whole save). On an existing assignment the new link is written on its own;
// for a new one she's told. links: the links after the creates; before: a copy from before them.
async function keepClassroomLinksAfterFailedSave(activityId, links, before) {
    const created = Object.keys(links || {}).filter(c => !before || before[c] !== links[c]);
    if (!created.length) return false;
    let kept = false;
    if (activityId) {
        try {
            const a = await db.activities.get(activityId);
            if (a) {
                const merged = { ...(a.classroomLinks || {}) };
                for (const c of created) merged[c] = links[c];
                await db.activities.update(activityId, { classroomLinks: merged });
                kept = true;
                // i435 fix 2 (META, Dec 15): the kept link changes the missing-work plan's Classroom field: push it at once (quiet)
                if (typeof behindList !== 'undefined') behindList.pushMissingPlan('assignment-save');
            }
        } catch (e) { console.error('Keeping the Classroom link failed:', e); }
    }
    ui.showToast(kept
        ? 'The save failed, but the Classroom assignment it just created is still linked here. Nothing else was saved. Save again.'
        : 'The save failed after the Classroom assignment was created, so ShopFlow isn\'t linked to it. Nothing was saved. Saving again creates another one: delete the extra one in Classroom.', 'warning', 12000);
    return kept;
}

async function ensureEnrollment(studentId, period, schoolYear) {
    try {
        const existing = await db.enrollments
            .where('[studentId+period+schoolYear]')
            .equals([studentId, period, schoolYear])
            .first();
        if (!existing) {
            await db.enrollments.add({
                studentId, period, schoolYear, createdAt: new Date().toISOString()
            });
        }
    } catch (err) {
        console.warn('ensureEnrollment index lookup failed, using fallback scan:', err.message);
        // Fallback: manual scan if compound index query fails due to type mismatch
        const all = await db.enrollments
            .where('studentId').equals(studentId)
            .toArray();
        const match = all.find(e =>
            String(e.period) === String(period) &&
            String(e.schoolYear) === String(schoolYear)
        );
        if (!match) {
            await db.enrollments.add({
                studentId, period, schoolYear, createdAt: new Date().toISOString()
            });
        }
    }
}

// i430: an enrollment she ended has endedOn (YYYY-MM-DD), the first day it no longer counts. It is
// ended on a day when endedOn is that day or earlier (default today); with no endedOn, or an endedOn
// still ahead, it is current. Every "who is in this period now" reader leaves ended ones out; history
// (the student page, past attendance, analytics) keeps them. Not indexed: no Dexie change.
function enrollmentEnded(e, onDate) {
    if (!e || !e.endedOn) return false;
    return String(e.endedOn).slice(0, 10) <= String(onDate || getTodayString()).slice(0, 10);
}

// i430: "Jan 4, 2027" for a YYYY-MM-DD date (read as a local date, so it never shifts a day)
function formatEndedOn(d) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
    if (!m) return String(d || '');
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const utils = {
    // Timestamp helper
    timestamp: function() {
        return new Date().toISOString();
    }
};

// ============================================
// SECURITY UTILITIES
// ============================================

/**
 * Escapes user-supplied text before inserting into innerHTML.
 * Prevents XSS attacks from malicious student names, notes, etc.
 */
function escapeHtml(text) {
    if (text == null) return '';
    // Quotes are escaped too, so values are safe inside HTML attributes (value="...").
    // Note: escaping can't make a string safe inside an inline onclick="f('...')" handler;
    // pass ids there instead.
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Restored from commit b22d5c5^ (deleted 14 May 2026; its callers were left behind).
// Two fixes: a checkpoint completed ON its suggested date counts as on time (the old
// string compare treated it as late), and a one-level rubric no longer divides by zero.
function calculateFinalGrade(activity, studentId, submission, checkpoints, completions) {
    const cpWeight = (activity.checkpointGradeWeight || 0) / 100;
    const assignmentWeight = 1 - cpWeight;

    // Checkpoint score (0–1)
    let cpScore = 0;
    if (checkpoints.length > 0 && cpWeight > 0) {
        const studentCompletions = completions.filter(function(c) {
            return String(c.studentId) === String(studentId) && c.completed;
        });
        if (activity.checkpointGradeMode === 'timeliness') {
            let cpPoints = 0;
            checkpoints.forEach(function(cp) {
                const completion = studentCompletions.find(function(c) { return c.checkpointId === cp.id; });
                if (completion) {
                    const doneOn = completion.completedAt ? formatDateString(new Date(completion.completedAt)) : '';
                    const onTime = !cp.suggestedDate || (doneOn && doneOn <= String(cp.suggestedDate).slice(0, 10));
                    cpPoints += onTime ? 1 : 0.5;
                }
            });
            cpScore = cpPoints / checkpoints.length;
        } else {
            cpScore = studentCompletions.filter(function(c) {
                return checkpoints.some(function(cp) { return cp.id === c.checkpointId; });
            }).length / checkpoints.length;
        }
    }

    // Assignment score (0–1)
    let assignmentScore = 0;
    if (submission) {
        const scoringType = activity.scoringType || 'complete-incomplete';
        if (scoringType === 'rubric' && submission.rubricScores && activity.rubric) {
            const levels = activity.rubric.levels || [];
            const criteria = activity.rubric.criteria || [];
            let total = 0;
            criteria.forEach(function(c) {
                const idx = levels.indexOf(submission.rubricScores[c.name]);
                if (idx >= 0) {
                    total += levels.length > 1 ? (levels.length - 1 - idx) / (levels.length - 1) : 1;
                }
            });
            assignmentScore = criteria.length > 0 ? total / criteria.length : 0;
        } else if (scoringType === 'points' && submission.score != null) {
            const max = activity.defaultPoints || 100;
            assignmentScore = submission.score / max;
        } else if (scoringType === 'complete-incomplete') {
            assignmentScore = (submission.status === 'graded' || submission.status === 'submitted') ? 1 : 0;
        }
    }

    return {
        finalScore: (cpScore * cpWeight) + (assignmentScore * assignmentWeight),
        cpScore: cpScore,
        assignmentScore: assignmentScore,
        cpWeight: cpWeight,
        assignmentWeight: assignmentWeight
    };
}

// ---- s730: one set of date helpers ----
// A school date is a 'YYYY-MM-DD' string on the device's own calendar (her PC and iPad are on New York
// time). Never take a date from toISOString(): that is UTC, which is already tomorrow after 7 PM (8 PM in
// summer). And never new Date('YYYY-MM-DD'): that is midnight UTC, the evening before in New York.
//   today ............ getTodayString()
//   a Date -> date ... formatDateString(d)            (a 'YYYY-MM-DD…' string comes back as its own date)
//   date -> a Date ... parseDateString(s)             (local midnight; a date-time string as written)
//   date + n days .... addDaysToDateString(s, n)
//   due moment ....... dueMoment(s)                   (a date-only due date lasts to the end of that day)
//   wall clock -> ISO  localDateTimeToISO(date, time)  (DST-safe: 6:00 AM is 6:00 AM in March too)
//   no-school day .... isNoSchoolDate(s, niDays)      (holiday, break or no-school, start-end range)
//   any NI row ....... nonInstructionalDayOn(s, niDays) (also delays and early dismissals)
//   school day ....... isSchoolDate(s, niDays)        (a weekday that isn't a no-school day)
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD' -> a Date at local midnight that day. Any other string (a date-time, with or without a
// zone) is read as written. A Date is copied. Empty or unreadable -> null.
function parseDateString(value) {
    if (value == null || value === '') return null;
    if (value instanceof Date) return isNaN(value) ? null : new Date(value.getTime());
    const m = DATE_ONLY_RE.exec(String(value));
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
    return isNaN(d) ? null : d;
}

// 'YYYY-MM-DD' plus n calendar days (n may be negative), on the local calendar
function addDaysToDateString(dateStr, n) {
    const d = parseDateString(String(dateStr || '').slice(0, 10));
    if (!d) return null;
    d.setDate(d.getDate() + Number(n || 0));
    return formatDateString(d);
}

// When a due date has passed: a date-only due date ('YYYY-MM-DD': tasks, snoozes, checkouts) lasts to the
// end of that day on the device's calendar; a date-time is that moment. null when empty or unreadable.
function dueMoment(value) {
    if (value == null || value === '') return null;
    const m = DATE_ONLY_RE.exec(String(value));
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
    return parseDateString(value);
}

// i445 (q22): one student's due date for one assignment: their own extension (submission.dueDate,
// 'YYYY-MM-DD', set on the Grading tab) when there is one, else the assignment's (endDate). Every
// per-student late or missing check reads it; per-assignment checks keep reading endDate.
//
// B28 (i446): with opts { student, nonInstructionalDays }, a student marked "Extended time" on this
// device (accommodations, below) gets the assignment's date moved on by that many school days, the way
// an extension would; an explicit extension on the row still wins. Without opts nothing changes, so
// only the readers that pass opts (the Behind list, the overdue alert) see the device's flag.
// opts.student is the student row (the flag is keyed by its uid); a bare opts.studentId, or the
// submission's studentId, finds only a flag kept for a student with no uid.
function dueDateFor(activity, submission, opts) {
    const own = submission && !submission.deletedAt && submission.dueDate ? String(submission.dueDate).slice(0, 10) : null;
    if (own && DATE_ONLY_RE.test(own)) return own;
    const base = activity && activity.endDate ? String(activity.endDate).slice(0, 10) : null;
    if (!base || !opts) return base;
    const who = opts.student || (opts.studentId != null ? opts.studentId : (submission ? submission.studentId : null));
    const n = who == null ? 0 : accommodations.extraDays(who);
    let d = base;
    for (let i = 0; i < n && d; i++) d = nextSchoolDateAfter(d, opts.nonInstructionalDays || []);
    return d || base;
}

// i445: the first school day after dateStr (s730's calendar), for the extension's default date
function nextSchoolDateAfter(dateStr, nonInstructionalDays) {
    let d = addDaysToDateString(dateStr, 1);
    for (let i = 0; d && i < 60 && !isSchoolDate(d, nonInstructionalDays); i++) d = addDaysToDateString(d, 1);
    return d;
}

// ============================================
// ACCOMMODATION FLAGS (Beta B28, item i446): her marks on a student, kept on THIS DEVICE ONLY.
// They are not in the database, so they are never in the sync file, the Drive backup, the automatic
// backups, Export JSON, the Hub payload (or the widget, which reads it), any other export or print,
// an email, a Classroom call or the would-send log. They live in one Local Storage key that no sync,
// backup, export or send code reads (tests/static-checks.mjs fails if one of those files names it).
// Her two devices can differ, and the card says so. A reset device loses its flags (switch-over list).
// Nothing here is logged: no flag name is ever written next to a student id.
// ============================================

// PLACEHOLDER (META, Dec 14): the final list is hers, as a Decisions row before switch-over. A different
// list is a change to this constant only. Fixed words, no free text. days: true = "adds school days".
const ACCOMMODATION_FLAGS = [
    { id: 'extended-time', label: 'Extended time', days: true },
    { id: 'note-only', label: 'Note only', days: false }
];

// Keyed by the student's uid (P20), as dashKeepers keys its snoozes: in uid mode her two devices'
// local ids can differ, so a copy-in or Refresh from the other device's file can give a student a
// different id. A student with no uid yet falls back to the local id (a record with no uid).
// Every function takes the student row ({ id, uid }); a bare id means a student with no uid.
const accommodations = {
    KEY: 'device-accommodations',   // one list of { uid, studentId, flag, days, setAt } (uid null: keyed by id)
    DEFAULT_DAYS: 1,                // as i445's extension: one school day
    MAX_DAYS: 20,

    // B01's appStorage (the beta's own ShopFlowBeta: names) when the build has it, else today's Local Storage
    _area: function() { return appStorage.local; },

    _read: function() {
        try {
            const v = JSON.parse(this._area().getItem(this.KEY) || '[]');
            return Array.isArray(v) ? v.filter(r => r && (r.uid || r.studentId != null) && ACCOMMODATION_FLAGS.some(f => f.id === r.flag)) : [];
        } catch (e) { return []; }
    },

    _write: function(list) {
        try {
            if (list.length) this._area().setItem(this.KEY, JSON.stringify(list));
            else this._area().removeItem(this.KEY);
            return true;
        } catch (e) { return false; }   // storage refused or full: the card says it wasn't saved
    },

    _days: function(value) {
        const n = Math.round(Number(value));
        return Number.isFinite(n) && n >= 1 ? Math.min(n, this.MAX_DAYS) : this.DEFAULT_DAYS;
    },

    // Who a call means: { uid, id } from a student row, or { uid: null, id } from a bare id
    _who: function(student) {
        if (student && typeof student === 'object') return { uid: student.uid ? String(student.uid) : null, id: student.id != null ? String(student.id) : null };
        return { uid: null, id: student != null ? String(student) : null };
    },

    // A record is this student's: by uid when the student has one; else a record with no uid and the same id
    _mine: function(r, who) {
        if (who.uid) return String(r.uid || '') === who.uid;
        return !r.uid && who.id != null && String(r.studentId) === who.id;
    },

    // The one read for other screens (the quick-look card, B33; the printouts' exclusion, B32):
    // this student's flags on this device, in ACCOMMODATION_FLAGS order, as copies. Pass the student row.
    flagsFor: function(student) {
        const who = this._who(student);
        const rows = this._read().filter(r => this._mine(r, who));
        return ACCOMMODATION_FLAGS.filter(f => rows.some(r => r.flag === f.id)).map(({ id, label, days }) => {
            const r = rows.find(x => x.flag === id);
            return { flag: id, label, days: days ? this._days(r.days) : null, setAt: r.setAt || null };
        });
    },

    // Turns one flag on (with its days, for a flag that has them) or off. Returns true when saved.
    set: function(student, flag, on, days) {
        const def = ACCOMMODATION_FLAGS.find(f => f.id === flag);
        const who = this._who(student);
        if (!def || (!who.uid && who.id == null)) return false;
        const list = this._read().filter(r => !(this._mine(r, who) && r.flag === flag));
        if (on) list.push({ uid: who.uid, studentId: who.id, flag, days: def.days ? this._days(days) : null, setAt: new Date().toISOString() });
        return this._write(list);
    },

    // School days "Extended time" adds to this student's in-app due dates on this device (0 when not set)
    extraDays: function(student) {
        const f = this.flagsFor(student).find(x => x.days != null);
        return f ? f.days : 0;
    }
};

// The ISO (UTC) moment of a wall-clock date and time on the device: localDateTimeToISO('2027-03-15', '06:00')
// is 10:00 UTC (daylight time) where a hard-coded -05:00 gave 11:00 UTC, 7 AM. Also takes one
// datetime-local value ('2027-03-15T06:00'). null when unreadable.
function localDateTimeToISO(dateStr, timeStr) {
    let date = String(dateStr || '');
    let time = timeStr == null ? '' : String(timeStr);
    if (!time && date.includes('T')) { time = date.slice(11); date = date.slice(0, 10); }
    const m = DATE_ONLY_RE.exec(date);
    const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time || '00:00');
    if (!m || !t) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]), Number(t[3] || 0));
    return isNaN(d) ? null : d.toISOString();
}

// s730: the non-instructional row (any type: delays and early dismissals too) whose day or start-end
// range holds dateStr, or null. Reads start (and end) as Settings saves them; an older row's date too.
// The calendar's labels, the schedule auto-detect and the next-Wildcat-day finder use it.
function nonInstructionalDayOn(dateStr, nonInstructionalDays) {
    if (!dateStr) return null;
    return (nonInstructionalDays || []).find(ni => {
        const first = ni && (ni.start || ni.date);
        if (!first) return false;
        if (ni.end) return dateStr >= first && dateStr <= ni.end;
        return dateStr === first;
    }) || null;
}

// s730: a school day: Monday to Friday, and not a no-school day (isNoSchoolDate). Delays and early
// dismissals are school days. The same days getSchoolDayPosition and nthSchoolDayDate count.
function isSchoolDate(dateStr, nonInstructionalDays) {
    const d = parseDateString(dateStr);
    if (!d || !DATE_ONLY_RE.test(String(dateStr))) return false;
    const dow = d.getDay();
    return dow !== 0 && dow !== 6 && !isNoSchoolDate(dateStr, nonInstructionalDays);
}

function formatDateString(d) {
    if (!d) d = new Date();
    if (typeof d === 'string') {
        // s730: a stored date stays its own date (new Date('2026-12-10') is Dec 9 in New York)
        if (/^\d{4}-\d{2}-\d{2}/.test(d) && !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(d)) return d.slice(0, 10);
        d = new Date(d);
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getTodayString() {
    return formatDateString(new Date());
}

// i388 (her request, Nov 10): which guide is imported, when, and whether students have it. Teacher-only.
// A contract import stores guideVersion (the guide's own label, e.g. "v7"; null when the guide has none)
// and importedAt on the assignment. "Not synced yet" shows while the last import is later than the last
// successful Hub sync (lastHubSync, written only on success by Full Edit's and the card's Sync and by
// End Class): an import doesn't reach students until a sync. No importedAt (never imported) → no tag.
// Returns null or { label: "v7 · imported Dec 10", notSynced, text: label plus " · not synced yet", title }.
function guideImportTag(activity, now) {
    if (!activity || !activity.importedAt) return null;
    const at = new Date(activity.importedAt);
    if (isNaN(at.getTime())) return null;
    const version = typeof activity.guideVersion === 'string' ? activity.guideVersion.trim() : '';
    const sameYear = at.getFullYear() === (now || new Date()).getFullYear();
    const day = at.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
    const synced = activity.lastHubSync ? Date.parse(activity.lastHubSync) : NaN;
    const notSynced = isNaN(synced) || synced < at.getTime();
    const label = (version ? version + ' · ' : '') + 'imported ' + day;
    const title = (version ? 'Guide ' + version : 'Guide (no version in the file)') + ' imported ' + at.toLocaleString() + '. '
        + (notSynced ? 'Not synced to the Student Hub since this import, so students don\'t have it yet.'
            // Beta B13 (B2W's rule, i615): in the beta no send happens, so a stored time came with the copy of her live app
            : ((typeof betaCopy !== 'undefined' && betaCopy.isBeta()) ? 'Last synced to the Student Hub in your live app ' : 'Synced to the Student Hub ') + new Date(synced).toLocaleString() + '.');
    return { label, notSynced, text: label + (notSynced ? ' · not synced yet' : ''), title };
}

// The tag's inner HTML (words first; "not synced yet" in the warning colour), or '' for no tag
function guideImportTagHtml(activity) {
    const tag = guideImportTag(activity);
    if (!tag) return '';
    return escapeHtml(tag.label) + (tag.notSynced ? ' · <strong class="guide-tag-unsynced" style="color: var(--color-warning);">not synced yet</strong>' : '');
}

// Fills (or hides) one tag element from the stored assignment
function showGuideImportTag(el, activity) {
    if (!el) return;
    const tag = guideImportTag(activity);
    el.innerHTML = guideImportTagHtml(activity);
    el.title = tag ? tag.title : '';
    el.style.display = tag ? '' : 'none';
}

// One CSV cell (SEC16, 3-08): a value starting with = + - @ (or a tab or return) gets a leading
// apostrophe so a spreadsheet shows it as text instead of running it as a formula; a value with a
// comma, quote or line break is quoted, with its quotes doubled.
function csvCell(value) {
    let s = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function csvRow(values) {
    return values.map(csvCell).join(',') + '\n';
}

function downloadCSV(csvContent, filename) {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${filename}_${getTodayString()}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function csvEscape(value) {
    if (value == null) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
}

// The form's editor id from its URL, or null (i156). A students' link
// (.../forms/d/e/<published id>/viewform) has no editor id: the old pattern read
// "e" out of it, which the script can't open. With null, Check Submissions reads
// the form's response sheet instead.
function formIdFromUrl(url) {
    const match = /\/forms\/d\/([a-zA-Z0-9_-]+)/.exec(String(url || ''));
    if (!match || match[1] === 'e') return null;
    return match[1];
}

function excludeDeleted(records) {
    return records.filter(r => !r.deletedAt);
}

// i429 (H3): true when dateStr is a no-school day: inside a holiday, break or no-school row's range,
// start to end (one day when end is empty), as Settings saves them (start, end). An older row's
// date is still read. A delay or an early dismissal is a school day, as in getSchoolDayPosition,
// so its attendance counts. Used by the attendance rate on the student detail page, the attendance
// CSV export and the analytics export. i415's date warning (js/ui/modals.js) checks every type.
const NO_SCHOOL_DAY_TYPES = ['holiday', 'break', 'no-school'];
function isNoSchoolDate(dateStr, nonInstructionalDays) {
    if (!dateStr) return false;
    return (nonInstructionalDays || []).some(ni => {
        if (!ni || (ni.type && !NO_SCHOOL_DAY_TYPES.includes(ni.type))) return false;
        const first = ni.start || ni.date;
        if (!first) return false;
        if (ni.end) return dateStr >= first && dateStr <= ni.end;
        return dateStr === first;
    });
}

// ============================================
// STANDALONE FUNCTIONS
// ============================================

async function logAction(action, entityType, entityId, description) {
    try {
        await db.activityLog.add({
            action: action,
            entityType: entityType,
            entityId: entityId,
            description: description,
            timestamp: new Date().toISOString()
        });

        // Trim to 100 entries — delete oldest if over limit
        const count = await db.activityLog.count();
        if (count > 100) {
            const excess = await db.activityLog
                .orderBy('id')
                .limit(count - 100)
                .primaryKeys();
            await db.activityLog.bulkDelete(excess);
        }
    } catch (err) {
        // Activity logging should never break the app — fail silently
        console.warn('Activity log write failed:', err);
    }
}

function formatTimeAgo(date) {
    const now = new Date();
    const seconds = Math.floor((now - date) / 1000);

    if (seconds < 60) return 'Just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'Yesterday';
    if (days < 7) return `${days}d ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function displayName(student, format) {
    if (!student) return 'Unknown';
    format = format || 'first-last';
    const first = (student.firstName || '').trim();
    const last = (student.lastName || '').trim();
    // Fallback to legacy name field if migration hasn't run
    if (!first && !last) return student.name || 'Unknown';
    switch (format) {
        case 'last-first':
            return last ? (last + ', ' + first).trim() : first;
        case 'first-last':
        default:
            return (first + ' ' + last).trim() || 'Unknown';
    }
}

async function getNextAnonId() {
    // P20 (D-b): after the identity cutover, new students get a random anonId (both devices can add
    // students then); existing ones keep theirs. Before it, the counter as today.
    if (typeof identity !== 'undefined' && await identity.uidMode()) return identity.newAnonId();
    const setting = await db.settings.get('anon-id-counter');
    let counter = (setting && setting.value) ? setting.value : 1;
    const padded = String(counter).padStart(4, '0');
    const anonId = 'STU-' + padded;
    await db.settings.put({ key: 'anon-id-counter', value: counter + 1 });
    return anonId;
}

function sortByStudentName(a, b) {
    const lastCmp = (a.lastName || '').localeCompare(b.lastName || '');
    return lastCmp !== 0 ? lastCmp : (a.firstName || '').localeCompare(b.firstName || '');
}

function gradingSortStudents(students, submissionMap) {
    const statusRank = { 'not-started': 0, 'in-progress': 1, 'submitted': 2, 'graded': 3 };
    return students.slice().sort((a, b) => {
        const aStatus = submissionMap.get(a.id)?.status || 'not-started';
        const bStatus = submissionMap.get(b.id)?.status || 'not-started';
        const statusCmp = (statusRank[aStatus] || 0) - (statusRank[bStatus] || 0);
        if (statusCmp !== 0) return statusCmp;
        return sortByStudentName(a, b);
    });
}

function getSchoolDayPosition(todayStr, activityStartDate, activityEndDate, nonInstructionalDays) {
    // Only count no-school types (delays and early dismissals are still school days).
    // s730: the one no-school check, isNoSchoolDate (start-end range; an older row's date too)
    const isNoSchoolDay = (dateStr) => isNoSchoolDate(dateStr, nonInstructionalDays);

    // Parse dates as local (avoiding timezone issues)
    const startParts = activityStartDate.split('-');
    const endParts = activityEndDate.split('-');
    const start = new Date(startParts[0], startParts[1] - 1, startParts[2]);
    const end = new Date(endParts[0], endParts[1] - 1, endParts[2]);

    // Check if today is within the activity's date range
    if (todayStr < activityStartDate || todayStr > activityEndDate) return null;

    let totalDays = 0;
    let currentDay = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
        const cursorStr = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
        const dayOfWeek = cursor.getDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

        if (!isWeekend && !isNoSchoolDay(cursorStr)) {
            totalDays++;
            if (cursorStr <= todayStr) {
                currentDay = totalDays;
            }
        }

        cursor.setDate(cursor.getDate() + 1);
    }

    if (currentDay === 0) return null; // today itself is a non-school day somehow
    return { currentDay, totalDays };
}

// i375: the date of school day `dayNumber` of an assignment that starts on startDate, counted the way
// getSchoolDayPosition counts: weekends and no-school days (holiday, break, no-school) are skipped, delays
// and early dismissals count, and day 1 is the start date itself when it's a school day (else the first
// school day after it). Returns 'YYYY-MM-DD', or null for a missing start date or a day number below 1.
function nthSchoolDayDate(startDate, dayNumber, nonInstructionalDays) {
    if (typeof startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return null;
    if (!Number.isInteger(dayNumber) || dayNumber < 1) return null;
    const isNoSchoolDay = (dateStr) => isNoSchoolDate(dateStr, nonInstructionalDays);   // s730
    const parts = startDate.split('-');
    const cursor = new Date(parts[0], parts[1] - 1, parts[2]);
    let count = 0;
    for (let guard = 0; guard < 3660; guard++) {
        const cursorStr = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
        const dayOfWeek = cursor.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6 && !isNoSchoolDay(cursorStr)) {
            count++;
            if (count === dayNumber) return cursorStr;
        }
        cursor.setDate(cursor.getDate() + 1);
    }
    return null;
}

// i369 (D-029 A): checkpoint timing "By date", worked out once when a checkpoint is ticked and frozen on the
// completion row. Teacher-only: the Hub payload and the widget never carry these fields.
// School days are the ones getSchoolDayPosition counts (weekends and holiday, break and no-school days are
// skipped; delays and early dismissals count). A day the student was absent (in any period) doesn't count.
// A target date on a day with no school moves to the next school day; a tick on a day with no school counts
// as the school day before it. Delta = school days from the target to the tick: negative is early.
// Strict rule: AHEAD at -1 or less, ON TIME at 0, BEHIND at 1 or more.
// Returns { timing: 'ahead'|'onTime'|'behind'|'noDate', schoolDaysDelta, targetDateAtCompletion }.
function checkpointTimingFor(targetDate, completedOn, nonInstructionalDays, absentDates) {
    const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
    const target = targetDate ? String(targetDate).slice(0, 10) : '';
    const done = completedOn ? String(completedOn).slice(0, 10) : '';
    if (!isDate(target) || !isDate(done)) return { timing: 'noDate', schoolDaysDelta: null, targetDateAtCompletion: isDate(target) ? target : null };
    const ni = nonInstructionalDays || [];
    const absent = new Set((absentDates || []).map(d => String(d).slice(0, 10)));
    const isSchoolDay = d => isSchoolDate(d, ni);   // s730: the one school-day check
    const shift = (d, by) => addDaysToDateString(d, by);   // s730
    let t = target;
    for (let g = 0; g < 400 && !isSchoolDay(t); g++) t = shift(t, 1);
    let c = done;
    for (let g = 0; g < 400 && !isSchoolDay(c); g++) c = shift(c, -1);
    let delta = 0;
    if (c > t) {          // late: school days after the target, up to and including the tick day
        for (let d = shift(t, 1), g = 0; d <= c && g < 3660; d = shift(d, 1), g++) if (isSchoolDay(d) && !absent.has(d)) delta++;
    } else if (c < t) {   // early: school days from the tick day up to (not including) the target
        for (let d = c, g = 0; d < t && g < 3660; d = shift(d, 1), g++) if (isSchoolDay(d) && !absent.has(d)) delta--;
    }
    return { timing: delta <= -1 ? 'ahead' : (delta === 0 ? 'onTime' : 'behind'), schoolDaysDelta: delta, targetDateAtCompletion: target };
}

// The stored "By date" result of a completion. A tick made before i369 (no stored timing) reads as NO DATE:
// there is no backfill (design v4, risk 1).
function byDateTimingOf(completion) {
    const t = completion && completion.timing;
    return ['ahead', 'onTime', 'behind', 'excused', 'noDate'].includes(t) ? t : 'noDate';
}

// Words, icon and colour together, always labelled "By date" (design v4, §4)
function byDateBadgeHtml(completion) {
    const t = byDateTimingOf(completion);
    const n = Math.abs(Number(completion && completion.schoolDaysDelta) || 0);
    const words = {
        ahead: '▲ AHEAD',
        onTime: '● ON TIME',
        behind: `▼ BEHIND · ${n} day${n === 1 ? '' : 's'}`,
        excused: '— EXCUSED',
        noDate: '○ NO DATE'
    }[t];
    const cls = { ahead: 'ahead', onTime: 'ontime', behind: 'behind', excused: 'none', noDate: 'none' }[t];
    return `<span class="by-date-badge by-date-badge--${cls}" data-by-date="${t}">By date: ${words}</span>`;
}

// "By date: 1 ahead · 2 on time · 1 behind · 3 no date" over the completed rows given (zero counts left out)
function byDateCountsText(completions) {
    const counts = { ahead: 0, onTime: 0, behind: 0, excused: 0, noDate: 0 };
    (completions || []).filter(c => c && c.completed).forEach(c => { counts[byDateTimingOf(c)]++; });
    const parts = [];
    if (counts.ahead) parts.push(`${counts.ahead} ahead`);
    if (counts.onTime) parts.push(`${counts.onTime} on time`);
    if (counts.behind) parts.push(`${counts.behind} behind`);
    if (counts.excused) parts.push(`${counts.excused} excused`);
    if (counts.noDate) parts.push(`${counts.noDate} no date`);
    return parts.length ? `By date: ${parts.join(' · ')}` : 'By date: nothing ticked yet';
}

async function getActiveNonInstructionalDays() {
    const niData = await db.settings.get('non-instructional-days');
    const allDays = niData?.value || [];
    const activeYear = await getActiveSchoolYear();
    return allDays.filter(d => !d.schoolYear || d.schoolYear === activeYear);
}

async function getSkillCategories() {
    const setting = await db.settings.get('skill-categories');
    return setting?.value || ['Safety', 'Fabrication', 'Design', 'Measurement', 'Digital', 'Other'];
}

// s700: names typed or pasted from a word processor carry curly quotes (‘ ’ “ ”). Matching treats them as
// the straight ' and ", so "Builder’s Vise" finds "Builder's Vise".
function foldQuotes(s) {
    return String(s ?? '').replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"');
}

// s700: a library record's natural key (a skill's or an inventory item's name, a standard's code): curly
// quotes as straight ones, trimmed, runs of spaces as one, any capitals. '' for a blank one.
function libraryKey(s) {
    return foldQuotes(s).trim().replace(/\s+/g, ' ').toLowerCase();
}

// This device's name in the Drive sync: 'iPad' or 'PC'
function syncThisDevice() {
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return isIOS ? 'iPad' : 'PC';
}

// ---- Sync epoch (skills migration, P16 design C4.2 N6) ----
// A one-off data change (the skills migration; later the identity cutover) writes the setting
// 'sync-epoch'. Data from the other side of it is never merged: a Drive copy is refused, and a
// backup can only come in by Replace All. Until such an event runs, every epoch is null.
function syncEpochOf(data) {
    const rows = data && Array.isArray(data.settings) ? data.settings : [];
    const row = rows.find(r => r && r.key === 'sync-epoch');
    // P20 (§9 finding 2): a format-2 file marks its epoch '<id>/f2', so code from before P20
    // (which compares the whole string) refuses it. This code compares the part before the mark.
    return (row && row.value && row.value.id) ? String(row.value.id).replace(/\/f2$/, '') : null;
}

async function localSyncEpoch() {
    const row = await db.settings.get('sync-epoch');
    return (row && row.value && row.value.id) ? row.value.id : null;
}

// "before"/"after" wording for a copy's epoch compared with this device's
function epochSide(epoch) {
    if (typeof identity !== 'undefined' && identity.isUidEpoch(epoch)) return 'after the identity cutover';   // P20
    return epoch ? 'after the skills migration' : 'before the skills migration';
}

// ---- Hidden skills (skills migration, P16 design C3) ----
// A skill merged away by the migration carries deletedAt (+ mergedInto); a retired skill carries
// retiredAt. Both are hidden everywhere a skill can be picked, rated, counted or exported; their
// records stay on file (full export, backups and sync carry them). Levels marked merged carry
// deletedAt and are ignored too. Until a migration runs, no skill or level has these fields.
function isSkillHidden(s) { return !!(s && (s.deletedAt || s.retiredAt)); }

function isLevelLive(l) { return !!(l && !l.deletedAt); }

// i422: a checkpoint can carry its own level lines per skill it rates (teacher-only), stored on the
// checkpoint as skillLevels: [{ skillId, skillName, levels: { Beginning, Developing, Proficient, Advanced } }].
// A set of lines counts only when at least one line has text.
const LEVEL_LINE_ORDER = ['Beginning', 'Developing', 'Proficient', 'Advanced'];
function hasLevelLines(levels) {
    return !!levels && typeof levels === 'object' && Object.values(levels).some(t => t != null && String(t).trim() !== '');
}
// The checkpoint's own lines for one skill (its levels object), or null when it has none with text
function checkpointLevelLines(checkpoint, skillId) {
    const list = checkpoint && Array.isArray(checkpoint.skillLevels) ? checkpoint.skillLevels : [];
    const entry = list.find(e => e && e.skillId === skillId);
    return entry && hasLevelLines(entry.levels) ? entry.levels : null;
}

async function getVisibleSkills() {
    return (await db.skills.toArray()).filter(s => !isSkillHidden(s));
}

async function getHiddenSkillIds() {
    return new Set((await db.skills.toArray()).filter(isSkillHidden).map(s => s.id));
}

// activitySkills rows that count: not marked merged, and not on a hidden skill
async function getLiveSkillLinks(activityId) {
    const hidden = await getHiddenSkillIds();
    return (await db.activitySkills.where('activityId').equals(activityId).toArray())
        .filter(l => !l.deletedAt && !hidden.has(l.skillId));
}

// ---- Skills grading per class (plan row 3-01, i152) ----
// One settings row per class, 'mastery-mode-{classId}' — the spec's per-class masteryMode (§3), which
// the grading engine (3-06) reads. 'weighted-average' or 'current-best': the class is graded by skills,
// and the grading tab shows the Skill Observations and Professional Practice panels. 'off', or no row:
// it isn't. The row carries updatedAt, so a change reaches the other device (settings merge newer-wins).
const MASTERY_MODES = ['weighted-average', 'current-best'];

function isSkillsGradedMode(mode) { return MASTERY_MODES.includes(mode); }

async function getClassMasteryMode(classId) {
    const row = await db.settings.get('mastery-mode-' + classId);
    return row && isSkillsGradedMode(row.value) ? row.value : 'off';
}

async function setClassMasteryMode(classId, mode) {
    const key = 'mastery-mode-' + classId;
    const value = isSkillsGradedMode(mode) ? mode : 'off';
    const now = new Date().toISOString();
    const existing = await db.settings.get(key);
    await db.settings.put({ key, value, createdAt: (existing && existing.createdAt) || now, updatedAt: now });
    driveSync.markDirty();
    return value;
}

async function getCalculatedSkillLevels(studentId) {
    // Returns a Map of skillId -> calculated level based on assignment rubric skill scores
    // Weighted toward recent: each score gets weight = index + 1 (most recent = highest weight)
    const levelValues = { 'Beginning': 1, 'Developing': 2, 'Proficient': 3, 'Advanced': 4 };
    const valueLabels = { 1: 'Beginning', 2: 'Developing', 3: 'Proficient', 4: 'Advanced' };

    const submissions = (await db.submissions.toArray())
        .filter(s => s.studentId === studentId && s.skillScores && Object.keys(s.skillScores).length > 0)
        .sort((a, b) => (a.updatedAt || a.submittedAt || '').localeCompare(b.updatedAt || b.submittedAt || ''));

    const skillScoresMap = new Map(); // skillId -> [{value, weight}]

    submissions.forEach((sub, idx) => {
        const weight = idx + 1; // later submissions get higher weight
        for (const [skillId, level] of Object.entries(sub.skillScores)) {
            if (!levelValues[level]) continue;
            if (!skillScoresMap.has(skillId)) skillScoresMap.set(skillId, []);
            skillScoresMap.get(skillId).push({ value: levelValues[level], weight });
        }
    });

    const result = new Map();
    for (const [skillId, scores] of skillScoresMap) {
        const totalWeight = scores.reduce((sum, s) => sum + s.weight, 0);
        const weightedSum = scores.reduce((sum, s) => sum + s.value * s.weight, 0);
        const avg = weightedSum / totalWeight;
        // Round to nearest level
        const rounded = Math.round(avg);
        const clamped = Math.max(1, Math.min(4, rounded));
        result.set(skillId, { level: valueLabels[clamped], average: avg, count: scores.length });
    }
    return result;
}

// Returns the display label for a period value
function periodLabel(periodValue) {
    if (periodValue === 'wildcat') return state.flexPeriodName;
    return `Period ${periodValue}`;
}

// ============================================
// SHARED TASK CARD RENDERER
// ============================================
// Used by both dashboard.js and misc.js (Tasks page).
// Options:
//   compact:    true = dashboard row style, false = full card style (default false)
//   showDelete: true = show delete button (default false)
//   onComplete: function(taskId) — called when checkbox changes
//   onDelete:   function(taskId) — called when delete button clicked
//   onNavigate: function(taskId) — called when task body is tapped
//   refreshAll: function()       — called after swipe-complete or undo to refresh lists

function renderTaskCard(task, options = {}) {
    const {
        compact = false,
        showDelete = false,
        onComplete = null,
        onDelete = null,
        onNavigate = null,
        refreshAll = null
    } = options;

    // s730: a date-only due date ('YYYY-MM-DD') is that day on her calendar, overdue only once the day ends
    const dueDate = task.dueDate ? parseDateString(task.dueDate) : null;
    const dueDateOnly = !!task.dueDate && DATE_ONLY_RE.test(String(task.dueDate));
    const isOverdue = dueDate && dueMoment(task.dueDate) < new Date() && !task.completed;
    const isAbsenceFollowUp = task.subtype === 'absence-followup';
    const isAuto = task.type === 'auto';

    const priorityColors = {
        high: 'var(--color-error)',
        medium: 'var(--color-warning)',
        low: 'var(--color-text-secondary)'
    };

    const priorityLabels = {
        high: 'High',
        medium: 'Medium',
        low: 'Low'
    };

    // --- Border / background styling ---
    let borderStyle = '';
    if (compact) {
        // Dashboard compact style: thin left border
        if (isAbsenceFollowUp) {
            borderStyle = 'border-left: 3px solid var(--color-warning);';
        } else if (isAuto) {
            borderStyle = 'border-left: 3px solid var(--color-info);';
        }
    } else {
        // Full card style: thicker left border
        if (isOverdue) {
            borderStyle = 'border-left: 4px solid var(--color-error); background: var(--warn-bg);';
        } else if (isAbsenceFollowUp) {
            borderStyle = 'border-left: 4px solid var(--color-warning);';
        }
    }

    const el = document.createElement('div');
    el.dataset.taskId = String(task.id);

    // --- Absence badge ---
    const absenceBadge = isAbsenceFollowUp && task.absenceDates && task.absenceDates.length > 1
        ? `<span style="display:inline-block; background: var(--color-warning); color: var(--accent-ink); border-radius: var(--radius-pill); padding: 0 ${compact ? '6px' : '8px'}; font-size: ${compact ? '11px' : '12px'}; font-weight: 600; margin-left: 4px;">${task.absenceDates.length} days${compact ? '' : ' absent'}</span>`
        : (isAbsenceFollowUp && !compact)
            ? '<span style="display:inline-block; background: var(--color-warning); color: var(--accent-ink); border-radius: var(--radius-pill); padding: 0 8px; font-size: var(--type-label-size); font-weight: 600;">Absent</span>'
            : '';

    const labelPrefix = (isAbsenceFollowUp && !compact) ? icon('home') : '';   // R2: no icon on the dashboard row; the Tasks page keeps it (B05: a line icon)

    if (compact) {
        // ── Dashboard compact row ──
        el.className = 'dashboard-task-row';
        el.style.cssText = `display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-xs); ${isOverdue ? 'background: var(--warn-bg); border-color: var(--color-error);' : ''} ${borderStyle}`;

        el.innerHTML = `
            <input type="checkbox" data-task-complete="${task.id}" style="cursor: pointer; min-width: 20px;">
            <div style="flex: 1; min-width: 0; cursor: ${task.linkedEntityType ? 'pointer' : 'default'};" data-task-navigate="${task.id}">
                <div style="font-weight: 500; ${isAuto ? 'font-size: var(--font-size-body-small);' : ''}">${labelPrefix}${escapeHtml(task.description)}${absenceBadge}</div>
                ${dueDate ? `<div style="font-size: var(--type-label-size); color: ${isOverdue ? 'var(--color-error)' : 'var(--color-text-tertiary)'};">Due: ${escapeHtml(dueDate.toLocaleDateString())}</div>` : ''}
                ${isAbsenceFollowUp && !dueDate ? '<div style="font-size: var(--type-label-size); color: var(--color-text-tertiary);">Follow up when student returns</div>' : ''}
            </div>
            <span style="width: 8px; height: 8px; border-radius: 50%; background: ${priorityColors[task.priority] || priorityColors.medium}; flex-shrink: 0;"></span>
        `;
    } else {
        // ── Tasks page full card ──
        const followUpNote = isAbsenceFollowUp && !task.completed && !dueDate
            ? '<div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin-top: 2px;">Follow up when student returns</div>'
            : '';

        const snoozedNote = task.status === 'snoozed' && task.dueDate
            ? `<div style="font-size: var(--font-size-body-small); color: var(--color-info); font-style: italic; margin-top: 2px;">Snoozed to ${dueDate ? dueDate.toLocaleDateString() : escapeHtml(String(task.dueDate))}</div>`
            : '';

        el.className = 'card';
        el.style.cssText = `${borderStyle} ${task.completed ? 'opacity: 0.6;' : ''} margin-bottom: var(--space-sm);`;

        el.innerHTML = `
            <div class="card__body" style="display: flex; align-items: start; gap: var(--space-base);">
                <input type="checkbox"
                    ${task.completed ? 'checked' : ''}
                    data-task-complete="${task.id}"
                    style="margin-top: 4px; cursor: pointer; width: 20px; height: 20px;">

                <div style="flex: 1;">
                    <div style="font-weight: 500; font-size: var(--font-size-body-large); ${task.completed ? 'text-decoration: line-through;' : ''} ${task.status === 'snoozed' ? 'color: var(--color-text-secondary); font-style: italic;' : ''}">
                        ${labelPrefix}${escapeHtml(task.description)} ${absenceBadge}
                    </div>
                    ${followUpNote}
                    ${snoozedNote}

                    <div style="display: flex; gap: var(--space-base); margin-top: var(--space-xs); font-size: var(--font-size-body-small); color: var(--color-text-secondary);">
                        ${dueDate && task.status !== 'snoozed' ? `
                            <span style="color: ${isOverdue ? 'var(--color-error)' : 'var(--color-text-secondary)'};">
                                ${dueDateOnly ? dueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : dueDate.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            </span>
                        ` : ''}

                        <span style="display: flex; align-items: center; gap: 4px;">
                            <span style="width: 8px; height: 8px; border-radius: 50%; background: ${escapeHtml(priorityColors[task.priority])};"></span>
                            ${escapeHtml(priorityLabels[task.priority])} Priority
                        </span>

                        ${task.completed ? `
                            <span>✓ Completed ${new Date(task.completedAt).toLocaleDateString()}</span>
                        ` : ''}
                    </div>
                </div>

                ${showDelete ? `<button class="btn btn--danger" style="padding: var(--space-xs) var(--space-sm);" data-task-delete="${task.id}">Delete</button>` : ''}
            </div>
        `;
    }

    // --- Wire up callbacks via event delegation on this element ---
    const checkbox = el.querySelector('[data-task-complete]');
    if (checkbox && onComplete) {
        checkbox.addEventListener('change', () => onComplete(task.id));
    }

    const navTarget = el.querySelector('[data-task-navigate]');
    if (navTarget && onNavigate) {
        navTarget.addEventListener('click', () => {
            if (el._gestureState && el._gestureState.swipeOccurred) return;
            onNavigate(task.id);
        });
    }

    const deleteBtn = el.querySelector('[data-task-delete]');
    if (deleteBtn && onDelete) {
        deleteBtn.addEventListener('click', () => onDelete(task.id));
    }

    // --- Swipe gestures (touch only, non-completed tasks) ---
    if (!task.completed) {
        gestures.makeSwipeable(el, {
            onSwipeRight: () => {
                // Auto-task dismissal tracking
                if (task.type === 'auto' && task.autoKey) {
                    db.settings.get('dismissed-auto-tasks').then(setting => {
                        const dismissed = setting ? setting.value : [];
                        dismissed.push(task.autoKey);
                        db.settings.put({ key: 'dismissed-auto-tasks', value: dismissed });
                    });
                }
                db.tasks.update(task.id, {
                    completed: true,
                    status: 'completed',
                    completedAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                }).then(() => {
                    logAction('task-complete', 'task', task.id, `Completed task ${task.id}`);
                    if (typeof driveSync !== 'undefined') driveSync.markDirty();
                    ui.showUndoToast('Task completed!', () => {
                        db.tasks.update(task.id, {
                            completed: false,
                            status: 'pending',
                            completedAt: null,
                            updatedAt: new Date().toISOString()
                        }).then(() => {
                            if (typeof driveSync !== 'undefined') driveSync.markDirty();
                            if (refreshAll) refreshAll();
                        });
                    });
                    if (refreshAll) refreshAll();
                });
            },
            onSwipeLeft: () => {
                pages.tasks.showSnoozeUI(task.id, el);
            },
            rightColor: 'var(--color-success)',
            leftColor: 'var(--color-info)',
            rightIcon: '✓',
            leftIcon: icon('calendar'),
            ignoreSelector: compact
                ? 'input[type="checkbox"]'
                : 'input[type="checkbox"], .btn--danger'
        });
    }

    return el;
}

// ── I646: rubric scores merge criterion by criterion (data-loss safety fix) ──
// A submission row keeps one score per rubric criterion (rubricScores[name]) and, since I646, the
// time each criterion was last scored or reset (rubricScoreTimes[name], ISO, the clock updatedAt
// uses). A reset deletes the score and keeps its time: a reset marker. Where two copies of one
// (activityId, studentId) row meet (the Drive sync pull in id and uid mode, Merge import, and the
// de-dup steps after them), rubricScores becomes the union of both, criterion by criterion; every
// other field of the row stays newer-wins as before. Per criterion:
//  - only one copy knows it (a score or a reset marker): that copy's is kept;
//  - both have a time: the newer time wins (its score, or its reset);
//  - a copy with no time for it (a row written before I646, or by a device still on esb-v138)
//    counts its row's updatedAt as the time; the same value on both sides is simply kept;
//  - an exact tie: the newer row, then a fixed order, so both devices settle on the same answer.
// Nothing here writes on its own: callers write the result only as part of a merge.
const rubricMerge = {
    _has: (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k),
    _cmp: function(a, b) {
        const x = Date.parse(a), y = Date.parse(b);
        if (!isNaN(x) && !isNaN(y)) return x === y ? 0 : (x > y ? 1 : -1);
        a = String(a || ''); b = String(b || '');
        return a === b ? 0 : (a > b ? 1 : -1);
    },
    rowTime: r => String((r && (r.updatedAt || r.createdAt)) || ''),
    // One copy's knowledge of one criterion, or null if it has none
    _side: function(row, k) {
        const s = (row && row.rubricScores) || {}, t = (row && row.rubricScoreTimes) || {};
        const has = this._has(s, k), time = this._has(t, k) && t[k] ? String(t[k]) : '';
        if (!has && !time) return null;
        return { has, v: has ? s[k] : undefined, t: time, e: time || this.rowTime(row), row };
    },
    _same: (x, y) => x.has === y.has && (!x.has || JSON.stringify(x.v) === JSON.stringify(y.v)),
    // The union of two copies' rubric fields: { rubricScores, rubricScoreTimes? }, or null when
    // neither copy has either field. rubricScoreTimes is in the result only if a copy had it.
    merge: function(a, b) {
        const hasScores = !!(a && a.rubricScores) || !!(b && b.rubricScores);
        const hasTimes = !!(a && a.rubricScoreTimes) || !!(b && b.rubricScoreTimes);
        if (!hasScores && !hasTimes) return null;
        const keys = new Set();
        for (const r of [a, b]) for (const f of ['rubricScores', 'rubricScoreTimes']) {
            if (r && r[f] && typeof r[f] === 'object') Object.keys(r[f]).forEach(k => keys.add(k));
        }
        const scores = {}, times = {};
        for (const k of keys) {
            const x = this._side(a, k), y = this._side(b, k);
            let w;
            if (!x || !y) w = x || y;
            else if (this._same(x, y)) w = this._cmp(x.t, y.t) >= 0 ? x : y;
            else {
                let c = this._cmp(x.e, y.e);
                if (c === 0) c = this._cmp(this.rowTime(a), this.rowTime(b));
                if (c === 0) c = JSON.stringify([x.has, x.v === undefined ? null : x.v]) >= JSON.stringify([y.has, y.v === undefined ? null : y.v]) ? 1 : -1;
                w = c > 0 ? x : y;
            }
            if (w.has) scores[k] = w.v;
            if (w.t) times[k] = w.t;
        }
        const out = { rubricScores: scores };
        if (hasTimes) out.rubricScoreTimes = times;
        return out;
    },
    // Fold several copies of one row into the first (the de-dup steps: the kept row first). Returns
    // the kept row's new rubric fields, or null when no copy has any.
    mergeAll: function(rows) {
        let acc = rows[0], m = null;
        for (const r of rows.slice(1)) {
            const step = this.merge(acc, r);
            if (step) { m = step; acc = { ...acc, ...step }; }
        }
        return m;
    },
    _canon: function(o) {
        if (!o || typeof o !== 'object') return JSON.stringify(o === undefined ? null : o);
        return JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    },
    // True if writing m onto row would change its rubric fields
    differs: function(row, m) {
        if (!m) return false;
        if (this._canon(row && row.rubricScores) !== this._canon(m.rubricScores)) return true;
        if (this._has(m, 'rubricScoreTimes') && this._canon(row && row.rubricScoreTimes) !== this._canon(m.rubricScoreTimes)) return true;
        return false;
    },
    // A reset marker, now, for every criterion a row holds (used when its scores move into attempts[])
    resetAll: function(row, now) {
        const t = {};
        for (const f of ['rubricScores', 'rubricScoreTimes']) {
            if (row && row[f] && typeof row[f] === 'object') Object.keys(row[f]).forEach(k => { t[k] = now; });
        }
        return t;
    }
};
