// ----------------------------------------
// ABSENCE-AWARE PUNCTUALITY (i399, R5-4, roadmap s950) — HELD, NOT WIRED
// Her rule (Oct 8 punctuality rules; R5 keeper, Oct 31): no timeliness drop when the student was
// absent on the due date. This file only CLASSIFIES one submission. It maps to no rating, writes
// nothing, and nothing in the app loads or calls it: the grading release (s830) wires it.
// Pure: no DOM, no database, no network. Uses the s730 date helpers (js/core/utils.js):
// isSchoolDate (Mon-Fri and not a no-school day) and addDaysToDateString.
//
// classify({ dueDate, submittedDate, today, attendanceOnDue, nonInstructionalDays }) returns one of
//   { result: 'excused-absent', reason: 'Absent on the due date' }
//   { result: 'early' } | { result: 'on-due' } | { result: 'late', schoolDaysLate: n >= 1 }
//   { result: 'not-submitted', schoolDaysSinceDue: n >= 0 }
//   { result: 'no-due-date' } (no readable due date: nothing to classify)
// Dates are 'YYYY-MM-DD' (a date-time is cut to its date). attendanceOnDue is the student's mark for
// the class on the due date ('Absent', 'Present', 'Late', or null when attendance wasn't taken; null
// counts as not absent). A due date on a day with no school moves to the next school day, and a
// submission on a day with no school counts as the school day before it, as checkpointTimingFor does.
// ----------------------------------------
const absencePunctuality = {
    REASON_ABSENT: 'Absent on the due date',

    _date: function(v) {
        const s = v == null ? '' : String(v).slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    },

    // School days after `from`, up to and including `to` (0 when `to` is not after `from`)
    schoolDaysAfter: function(from, to, nonInstructionalDays) {
        let n = 0;
        for (let d = addDaysToDateString(from, 1), g = 0; d && d <= to && g < 3660; d = addDaysToDateString(d, 1), g++) {
            if (isSchoolDate(d, nonInstructionalDays)) n++;
        }
        return n;
    },

    classify: function(facts) {
        const f = facts || {};
        const ni = f.nonInstructionalDays || [];
        const due = this._date(f.dueDate);
        if (!due) return { result: 'no-due-date' };
        if (String(f.attendanceOnDue || '').toLowerCase() === 'absent') {
            return { result: 'excused-absent', reason: this.REASON_ABSENT };
        }
        let t = due;
        for (let g = 0; g < 400 && !isSchoolDate(t, ni); g++) t = addDaysToDateString(t, 1);
        const sub = this._date(f.submittedDate);
        if (!sub) {
            const today = this._date(f.today);
            return { result: 'not-submitted', schoolDaysSinceDue: today ? this.schoolDaysAfter(t, today, ni) : 0 };
        }
        let c = sub;
        for (let g = 0; g < 400 && !isSchoolDate(c, ni); g++) c = addDaysToDateString(c, -1);
        if (c < t) return { result: 'early' };
        if (c === t) return { result: 'on-due' };
        return { result: 'late', schoolDaysLate: this.schoolDaysAfter(t, c, ni) };
    }
};
