// ============================================
// Beta B15 (i619): one rule for a team's flag in words (boards C4 and F2; B13's E2 team cards use it too).
// B13 is not in this base and has no report yet, so the rule lives here, in its own module, for B13 to call.
// Order (task file 4.2): the most important open flag first, counts before words:
//   1. back from absence   ("1 back from absence")     from the checkpoint page's _statusFor(): st.back
//   2. need observation    ("2 need observation")      st.needObs
//   3. behind              ("1 day behind")            behindList's team entry (school days late)
//   4. cert missing        ("1 cert missing")          st.certMissingList
//   else "On track".
// Pure: reads what it is given, writes nothing.
// ============================================
const teamFlags = {
    ORDER: ['back', 'needObs', 'behind', 'cert', 'ok'],

    // st: pages.checkpoint._statusFor()'s result for the team on its current assignment (or null);
    // late: the team's behindList entry ({ daysLate }) on that assignment, or null.
    flagFor: function(st, late) {
        const n = x => (Array.isArray(x) ? x.length : 0);
        if (st && n(st.back)) return { kind: 'back', tone: 'warn', count: n(st.back), text: `${n(st.back)} back from absence` };
        if (st && n(st.needObs)) return { kind: 'needObs', tone: 'warn', count: n(st.needObs), text: `${n(st.needObs)} need observation` };
        if (late && Number(late.daysLate) > 0) {
            const d = Number(late.daysLate);
            return { kind: 'behind', tone: 'warn', count: d, text: `${d} ${d === 1 ? 'day' : 'days'} behind` };
        }
        if (st && n(st.certMissingList)) return { kind: 'cert', tone: 'warn', count: n(st.certMissingList), text: `${n(st.certMissingList)} cert missing` };
        return { kind: 'ok', tone: 'ok', count: 0, text: 'On track' };
    }
};
