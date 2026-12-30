// ============================================
// ROUTER / PAGE NAVIGATION
// ============================================

const router = {
    navigate: function(page, id) {
        // Beta B15 (i619) fix 1: today's Teams, Assignments and Progress routes open the course page (Teams,
        // Assignments or Overview) for the header's course, or the first course. Today's pages stay in the code.
        if (typeof pages !== 'undefined' && pages.course && pages.course.ROUTE_TABS[page]) { pages.course.openFor(null, pages.course.ROUTE_TABS[page]); return; }
        // Beta B12 (i597): attendance saves each tap, so there is nothing to ask about here. Leaving the
        // page after marking Wildcat drop-ins today runs their no-show step, as Save did.
        if (typeof pages !== 'undefined' && pages.attendance && pages.attendance.onPage && pages.attendance.onPage()) pages.attendance.leaving();
        // 3-15 (DL16): unsaved changes in Full Edit or on the checkpoint page ask before they're thrown away
        if (typeof guards !== 'undefined' && !guards.confirmLeave()) return;

        // Detail pages take the id of the record to show
        if (id !== undefined && id !== null) {
            if (page === 'student-detail') state.selectedStudent = id;
            if (page === 'team-detail') state.selectedTeam = id;
        }

        // Apply any pending Drive sync if app is now idle (Sprint 8)
        driveSync.applyPendingIfIdle();

        // Beta B17 (row #77): the page she leaves, so the student page's Back returns there
        const shownPage = document.querySelector('.page:not(.hidden)');
        if (shownPage && shownPage.id && shownPage.id !== `page-${page}`) state.lastPage = shownPage.id.replace(/^page-/, '');

        // Hide all pages
        document.querySelectorAll('.page').forEach(p => {
            p.classList.add('hidden');
        });
        
        // Show selected page
        const pageElement = document.getElementById(`page-${page}`);
        if (pageElement) {
            pageElement.classList.remove('hidden');
        }
        
        // Beta B10: the menu marks the page that is showing (detail pages mark their parent)
        const menuPage = {
            'student-detail': 'students',
            'team-detail': 'teams',
            'activity-detail': 'activities',
            'activity-edit': 'activities',
        }[page] || page;
        document.querySelectorAll('#app-menu [data-page]').forEach(item => {
            if (item.dataset.page === menuPage) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });
        if (typeof menuSheet !== 'undefined') menuSheet.close();
        
        // Render page content
        this.renderPage(page);
    },
    
    renderPage: function(page) {
    // Scroll to top on navigation
    window.scrollTo(0, 0);

    // Call appropriate render function based on page
    switch(page) {
        case 'dashboard':        pages.dashboard.render(); pages.dashboard.initPullToRefresh(); break;
        case 'students':         pages.students.render(); break;
        case 'student-detail':   pages.studentDetail.render(state.selectedStudent); break;
        case 'attendance':       pages.attendance.init(); break;
        case 'teams':            pages.teams.render(); break;
        case 'team-detail':      pages.teamDetail.render(state.selectedTeam); break;
        case 'activities':       pages.activities.render(); break;
        case 'activity-detail':  pages.activityDetail.render(state.selectedActivity); break;
        case 'activity-edit':    pages.activityEdit.render(state.editingActivityId); break;
        case 'checkpoint':       pages.checkpoint.render(); break;
        case 'inventory':        pages.inventory.enter(); break;   // B21: the menu opens H1
        case 'inventory-detail': pages.inventory.render(); break;
        case 'calendar':         pages.calendar.render(); break;
        case 'tasks':            pages.tasks.render(); break;
        case 'progress':         pages.progress.render(); break;
        case 'course':           pages.course.render(); break;   // Beta B15 (i619)
        case 'skills':           pages.skills.render(); break;
        case 'settings':         pages.settings.render(); break;
    }
},

handlePeriodChange: function() {
    const selectedPeriod = document.getElementById('period-select').value;
    state.setPeriod(selectedPeriod);
    
    const currentPage = document.querySelector('.page:not(.hidden)')?.id;
    
    if (currentPage === 'page-activities') {
        pages.activities.render();
    } else if (currentPage === 'page-teams') {
        pages.teams.render();
    } else if (currentPage === 'page-students') {
        pages.students.render();
    }
},
};
