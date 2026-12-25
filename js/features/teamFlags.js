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
// Assemble Beta 7 (queue v30, "B15 meeting B13: keep one team-flag rule"): B13 is in beta/main, so its rule
// (pages.checkpoint._flagWords, FLAG_ORDER) is the one rule; flagFor only adapts its words for C4 and F2.
const teamFlags = {
    // st: pages.checkpoint._statusFor()'s result for the team on its current assignment (or null);
    // late: the team's behindList entry ({ daysLate }) on that assignment, or null.
    flagFor: function(st, late) {
        const arr = x => (Array.isArray(x) ? x : []);
        const s = Object.assign({}, st || {}, { back: arr(st && st.back), needObs: arr(st && st.needObs), certMissingList: arr(st && st.certMissingList),
            behindDays: late && Number(late.daysLate) > 0 ? Number(late.daysLate) : 0, pacing: st && st.pacing ? st.pacing : null });
        const words = pages.checkpoint._flagWords(s);
        if (!words.length) return { kind: 'ok', tone: 'ok', count: 0, text: 'On track' };
        const top = words[0];
        const kind = s.back.length ? 'back' : s.needObs.length ? 'needObs' : (s.behindDays || s.pacing === 'behind') ? 'behind' : 'cert';
        return { kind, tone: 'warn', count: parseInt(top, 10) || 0, text: top };
    }
};
