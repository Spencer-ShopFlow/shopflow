// ============================================
// THE APP'S IDENTITY ON THE PAGE (Beta B01, item i576)
// Reads the build's settings (js/core/build.js). With identity 'today' it changes nothing.
// For the beta:
//   - at once (this script sits in the head after those tags): the window title, the manifest
//     (its own id, start_url and scope under /shopflow-beta/, so it installs beside her app), the
//     home-screen name and the Apple touch icon;
//   - once the page has loaded: the header's name, the "Beta · sending off" pill in the header
//     (every page shares it), Settings > Beta with the build number, and About.
// Job B06 restyles the pill with the header; B02 adds the would-send log to Settings > Beta,
// B03 adds Copy in my data, Refresh and Load sample data.
// ============================================

const appIdentity = {
    // The pill's words: it reads the sending setting
    pillText() {
        return SHOPFLOW_BUILD.sendingOn ? 'Beta' : 'Beta \u00b7 sending off';
    },

    applyHead() {
        const app = SHOPFLOW_BUILD.app;
        if (!app.isBeta) return;
        document.title = app.appName;
        const set = (selector, attr, value) => { const el = document.querySelector(selector); if (el) el.setAttribute(attr, value); };
        set('link[rel="manifest"]', 'href', app.manifest);
        set('link[rel="apple-touch-icon"]', 'href', app.appleIcon);
        set('meta[name="apple-mobile-web-app-title"]', 'content', app.shortName);
    },

    applyBody() {
        const app = SHOPFLOW_BUILD.app;
        if (!app.isBeta) return;
        const byId = id => document.getElementById(id);
        const logo = document.querySelector('.header__logo h1');
        if (logo) logo.textContent = app.appName;

        const pill = byId('beta-pill');
        if (pill) { pill.textContent = this.pillText(); pill.hidden = false; }

        const build = SHOPFLOW_BUILD.buildNumber || 'not set';
        const tabBtn = byId('settings-tab-btn-beta');
        if (tabBtn) {
            tabBtn.hidden = false;
            tabBtn.addEventListener('click', () => pages.settings.setTab('beta', tabBtn));
        }
        const buildEl = byId('beta-build-number');
        if (buildEl) buildEl.textContent = build;
        const sendingEl = byId('beta-sending-state');
        if (sendingEl) sendingEl.textContent = SHOPFLOW_BUILD.sendingOn ? 'on' : 'off';

        const aboutName = byId('about-app-name');
        if (aboutName) aboutName.textContent = app.appName;
        const aboutBuild = byId('about-build-number');
        if (aboutBuild) { aboutBuild.textContent = 'Build ' + build; aboutBuild.hidden = false; }
    }
};

appIdentity.applyHead();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => appIdentity.applyBody());
else appIdentity.applyBody();
