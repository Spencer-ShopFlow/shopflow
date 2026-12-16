// ============================================
// CONSTANTS
// ============================================

const QUICK_ACTION_REGISTRY = [
    { id: 'take-attendance', label: 'Take Attendance', btnClass: 'btn--primary', style: '', onclick: "router.navigate('attendance')" },
    { id: 'end-class', label: 'End Class', btnClass: 'btn--primary', style: 'background-color: var(--color-warning);', onclick: 'modals.showEndClass()' },
    { id: 'mark-checkpoints', label: 'Checkpoints', btnClass: 'btn--secondary', style: '', onclick: "state.updateCurrentPage('checkpoint')" },
    { id: 'check-inventory', label: 'Inventory', btnClass: 'btn--secondary', style: '', onclick: "router.navigate('inventory')" },
    { id: 'add-task', label: 'Add Task', btnClass: 'btn--secondary', style: '', onclick: 'modals.showAddTask()' },
    { id: 'check-all-submissions', label: 'Check Submissions', btnClass: 'btn--secondary', style: '', onclick: 'pages.dashboard.checkAllFormSubmissions(this)' }
];

// ============================================
// CHART HELPERS (Sprint 14.0)
// ============================================

// Beta B05 (i580): skill levels in the style guide's level shades. Every square still carries
// its letter or word, so colour is never the only cue. LEVEL_TEXT is the text the guide puts on each.
const LEVEL_FILL = { Beginning: 'var(--level-b)', Developing: 'var(--level-d)', Proficient: 'var(--level-p)', Advanced: 'var(--level-a)' };
const LEVEL_TEXT = { Beginning: 'var(--ink)', Developing: 'var(--ink)', Proficient: 'var(--accent-ink)', Advanced: 'var(--accent-ink)' };

// Beta B05 (row #240): courses are shades of the accent. A class shows its course's shade, worked out
// at display time from the class name; the colour stored with the class is never changed (the copy-in
// stays comparable with the live app). Pre-Engineering (or Engineering 0 / E0) course-pe, Engineering 1
// (E1) course-e1, Engineering 2 (E2) course-e2, Engineering 3 (E3) course-e3; no match: the accent.
// Marks only (bars, dots, borders), never behind text.
function courseShade(cls) {
    const name = String((cls && cls.name) || '').toLowerCase();
    if (/pre[-\s]?eng|engineering\s*(0|zero)\b|\be0\b/.test(name)) return 'var(--course-pe)';
    if (/engineering\s*(3|iii)\b|\be3\b/.test(name)) return 'var(--course-e3)';
    if (/engineering\s*(2|ii)\b|\be2\b/.test(name)) return 'var(--course-e2)';
    if (/engineering\s*(1|i)\b|\be1\b/.test(name)) return 'var(--course-e1)';
    return 'var(--accent)';
}

// Beta B05: the class form's colour field offers the four course shades (a datalist filled from the
// tokens, so no colour is written here). Values are lower-case #rrggbb, as <input type="color"> wants.
const courseShadeOptions = {
    TOKENS: ['--course-pe', '--course-e1', '--course-e2', '--course-e3'],
    value: function(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim().toLowerCase();
    },
    fill: function() {
        const list = document.getElementById('class-color-shades');
        if (!list || list.children.length) return;
        this.TOKENS.forEach(t => {
            const o = document.createElement('option');
            o.value = this.value(t);
            list.appendChild(o);
        });
    }
};

const CHART_COLORS = {
    // Okabe-Ito colorblind-safe palette
    // Beta B05: style-guide tokens; the stroke patterns below still tell the lines apart
    R: 'var(--warn)',
    A: 'var(--accent)',
    C: 'var(--ok)',
    E: 'var(--course-e3)',
    // General-purpose series colors
    series: ['var(--warn)', 'var(--accent)', 'var(--ok)', 'var(--course-e3)', 'var(--caution)', 'var(--course-pe)', 'var(--course-e2)']
};

const CHART_STROKES = {
    // Distinct stroke patterns for grayscale print readability
    R: '',           // solid
    A: '8,4',        // dashed
    C: '2,4',        // dotted
    E: '8,4,2,4',    // dash-dot
    series: ['', '8,4', '2,4', '8,4,2,4', '4,4', '12,4', '2,2']
};
