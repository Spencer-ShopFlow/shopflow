// ============================================
// THE BUILD'S SETTINGS (Beta B01, item i576)
// One file, loaded before every other script: first in index.html's head, and by the service
// worker (importScripts in sw.js). Three INDEPENDENT settings, so that switch-over (build plan
// section 5) can turn sending on and change the name without moving her data:
//   identity          'beta' or 'today': the app's name, short name, icons and manifest (its own
//                     id, start_url and scope under /shopflow-beta/)
//   storageNamespace  'ShopFlowBeta', or '' for today's names: the prefix of every database,
//                     saved setting and cache (js/core/storage.js is the only place that uses it)
//   sending           'off' or 'on': the header pill reads it; job B02 makes it effective
// plus buildNumber, shown in Settings > Beta and in About (the assemble session sets it at each
// publish; do not set it in a B-job).
// With identity 'today', storageNamespace '' and sending 'on', the app is today's app exactly.
// The test harness serves those values in place of the block below unless SHOPFLOW_BUILD=beta
// (tests/harness.mjs); pages under /shopflow-beta/ always get this file as it is.
// ============================================

/* <build-settings> */
const SHOPFLOW_BUILD_SETTINGS = {
    identity: 'beta',
    storageNamespace: 'ShopFlowBeta',
    sending: 'off',
    buildNumber: 'dev'
};
/* </build-settings> */

const SHOPFLOW_IDENTITIES = {
    today: {
        appName: 'ShopFlow for Teachers', shortName: 'ShopFlow',
        manifest: 'manifest.json', appleIcon: 'icon-192.png', isBeta: false
    },
    beta: {
        appName: 'ShopFlow Beta', shortName: 'ShopFlow Beta',
        manifest: 'manifest-beta.json', appleIcon: 'icons/beta-192.png', isBeta: true
    }
};

const SHOPFLOW_BUILD = (() => {
    const s = SHOPFLOW_BUILD_SETTINGS;
    // A namespace is letters and digits only, or '' (today's names). Anything else stops the app
    // here, before any database or setting is opened under a wrong name.
    if (typeof s.storageNamespace !== 'string' || !/^([A-Za-z][A-Za-z0-9]*)?$/.test(s.storageNamespace)) {
        throw new Error('build.js: storageNamespace must be letters and digits, or empty');
    }
    if (!SHOPFLOW_IDENTITIES[s.identity]) throw new Error('build.js: identity must be "today" or "beta"');
    if (s.sending !== 'on' && s.sending !== 'off') throw new Error('build.js: sending must be "on" or "off"');
    return Object.freeze({
        identity: s.identity,
        storageNamespace: s.storageNamespace,
        sending: s.sending,
        sendingOn: s.sending === 'on',
        buildNumber: String(s.buildNumber || ''),
        app: Object.freeze({ ...SHOPFLOW_IDENTITIES[s.identity] })
    });
})();
