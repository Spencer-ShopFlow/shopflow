// ============================================
// Building blocks (Beta B06, item i581): the header's menu button and "where you are" label.
// Look only: the menu button opens today's menu (the same as the sidebar toggle), and the label
// names the page that is showing. No inline handlers.
// ============================================
const headerBlocks = {
    PLACES: {
        'dashboard': 'Dashboard', 'students': 'Students', 'student-detail': 'Students · Student',
        'attendance': 'Attendance', 'teams': 'Teams', 'team-detail': 'Teams · Team',
        'activities': 'Assignments', 'activity-detail': 'Assignments · Assignment', 'activity-edit': 'Assignments · Full Edit',
        'checkpoint': 'Checkpoints', 'inventory': 'Inventory', 'calendar': 'Calendar', 'tasks': 'Tasks',
        'progress': 'Progress', 'skills': 'Skills', 'settings': 'Settings'
    },
    update: function() {
        const label = document.getElementById('header-where');
        if (!label) return;
        const shown = document.querySelector('main .page:not(.hidden), .page:not(.hidden)');
        const id = shown ? shown.id.replace(/^page-/, '') : '';
        label.textContent = this.PLACES[id] || '';
    },
    init: function() {
        const btn = document.getElementById('header-menu-btn');
        if (btn) btn.addEventListener('click', () => {
            const sidebar = document.getElementById('sidebar');
            const overlay = document.getElementById('sidebar-overlay');
            sidebar.classList.toggle('sidebar--open');
            overlay.classList.toggle('sidebar-overlay--visible');
            btn.setAttribute('aria-expanded', sidebar.classList.contains('sidebar--open') ? 'true' : 'false');
        });
        const watch = new MutationObserver(() => this.update());
        document.querySelectorAll('.page').forEach(p => watch.observe(p, { attributes: true, attributeFilter: ['class'] }));
        this.update();
    }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => headerBlocks.init());
else headerBlocks.init();
