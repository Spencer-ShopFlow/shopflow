// ============================================
// Sending words (Beta B06, item i581, fix 17 from B02's review): after a send that sending-off
// stopped, no message says something went out. Keyed on B01's build setting
// (SHOPFLOW_BUILD.sendingOn === false): the beta says what did not happen ("Sending is off: ...
// not sent"), never "Sent" or a check mark. Today's address (sending on) keeps its exact text.
// Stored records (the email log, the Classroom push log, lastHubSync) are left as they are.
// ============================================
const sendWords = {
    off: function() {
        return typeof SHOPFLOW_BUILD !== 'undefined' && SHOPFLOW_BUILD.sendingOn === false;
    },
    // Today's toast when sending is on; "Sending is off: <what did not happen>" (info) when it is off
    toast: function(liveText, liveType, offWhat, duration) {
        if (this.off()) return ui.showToast('Sending is off: ' + offWhat, 'info', duration);
        return ui.showToast(liveText, liveType, duration);
    },
    // Today's words when sending is on, the given words when it is off (button labels, status lines)
    text: function(liveText, offText) {
        return this.off() ? offText : liveText;
    },
    count: function(n, one, many) {
        return n + ' ' + (n === 1 ? one : many);
    }
};
