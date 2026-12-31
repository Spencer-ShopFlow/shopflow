/* ShopFlow loss check (i648 v1). Read only, counts only. Changes nothing. */
(async () => {
  const VERSION = 'i648 v1';
  const out = [], notRead = [], notes = [];
  const fmt = iso => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown time'; };
  const S = v => String(v);
  const isNum = v => /^\d+$/.test(S(v));
  // Opens a database only if it already exists, at its own version; never creates or upgrades one
  const openRO = async name => {
    if (indexedDB.databases) {
      const list = await indexedDB.databases();
      if (!list.some(d => d.name === name)) return null;
    }
    return new Promise(res => {
      let made = false;
      const rq = indexedDB.open(name);
      rq.onupgradeneeded = () => { made = true; rq.transaction.abort(); };
      rq.onsuccess = () => res(made ? (rq.result.close(), null) : rq.result);
      rq.onerror = e => { e.preventDefault(); res(null); };
      rq.onblocked = () => {};
    });
  };
  const all = (idb, store) => new Promise((res, rej) => {
    if (!idb.objectStoreNames.contains(store)) return res([]);
    const rq = idb.transaction(store, 'readonly').objectStore(store).getAll();
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
  const getOne = (idb, store, key) => new Promise((res, rej) => {
    const rq = idb.transaction(store, 'readonly').objectStore(store).get(key);
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
  const keysOf = (idb, store) => new Promise((res, rej) => {
    if (!idb.objectStoreNames.contains(store)) return res([]);
    const rq = idb.transaction(store, 'readonly').objectStore(store).getAllKeys();
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
  const epochOf = settings => {
    const r = (settings || []).find(x => x && x.key === 'sync-epoch');
    return r && r.value && r.value.id ? S(r.value.id).replace(/\/f2$/, '') : null;
  };
  // Criteria with a score (a time or reset marker alone is not a score)
  const scored = o => (o && typeof o === 'object') ? Object.keys(o).filter(k => o[k] !== undefined && o[k] !== null && o[k] !== '') : [];
  // One copy's pairs: key -> { scored: Set, attempts: Set, aid, sid, ok }
  const pairsOf = (copy, byUid, sameDevice) => {
    const aU = new Map((copy.activities || []).map(r => [S(r.id), r.uid]));
    const sU = new Map((copy.students || []).map(r => [S(r.id), r.uid]));
    const map = new Map(); let noKey = 0;
    for (const r of copy.submissions || []) {
      if (!r || typeof r !== 'object') continue;
      let key;
      if (byUid) {
        const au = aU.get(S(r.activityId)), su = sU.get(S(r.studentId));
        if (au && su) key = 'u:' + au + '|' + su;
        else if (sameDevice) key = 'i:' + S(r.activityId) + '|' + S(r.studentId);
        else { if (scored(r.rubricScores).length) noKey++; continue; }
      } else key = 'i:' + S(r.activityId) + '|' + S(r.studentId);
      let p = map.get(key);
      if (!p) { p = { scored: new Set(), attempts: new Set(), aid: r.activityId, sid: r.studentId, rowId: r.id }; map.set(key, p); }
      scored(r.rubricScores).forEach(k => p.scored.add(k));   // two rows for one pair: the union
      (Array.isArray(r.attempts) ? r.attempts : []).forEach(a => scored(a && a.rubricScores).forEach(k => p.attempts.add(k)));
    }
    return { map, noKey };
  };
  try {
    const device = (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) ? 'iPad' : 'PC';
    const other = device === 'iPad' ? 'PC' : 'iPad';
    let cache = '';
    try { cache = (await caches.keys()).filter(k => /^esb-/.test(k)).join(',') || 'none'; } catch (e) { cache = 'unknown'; }
    const app = await openRO('EngineeringSecondBrain');
    if (!app) {
      out.push(`ShopFlow loss check ${VERSION} · ${device} · ${new Date().toLocaleString('en-US')} · nothing was changed`);
      out.push('Not read: the app database (none on this browser at this address). No copy was compared.');
      console.log(out.join('\n')); return out.join('\n');
    }
    const now = { submissions: await all(app, 'submissions'), activities: await all(app, 'activities'), students: await all(app, 'students'), settings: await all(app, 'settings') };
    app.close();
    const localEpoch = epochOf(now.settings);
    const uidMode = typeof localEpoch === 'string' && localEpoch.startsWith('identity-uid-');
    out.push(`ShopFlow loss check ${VERSION} · ${device} · ${new Date().toLocaleString('en-US')} · cache ${cache} · ${uidMode ? 'uid' : 'id'} mode · nothing was changed`);
    // This device's ids for the printout (uid -> local id)
    const aId = new Map(now.activities.filter(r => r.uid).map(r => [r.uid, r.id]));
    const sId = new Map(now.students.filter(r => r.uid).map(r => [r.uid, r.id]));
    const nowP = { [true]: pairsOf(now, true, true).map, [false]: pairsOf(now, false, true).map };
    const nowScored = [...nowP[uidMode].values()].filter(p => p.scored.size).length;
    out.push(`Now: ${nowScored} pairs (assignment, student) with rubric scores`);

    const found = new Map();   // pair key -> { before, now, copy, more, moved }
    const copyLines = [];
    const compare = (label, copy, sameDevice) => {
      const ep = epochOf(copy.settings);
      let byUid = uidMode;
      if (ep !== localEpoch) {
        if (!sameDevice) { notRead.push(`${label} (from a different sync event; not compared)`); return; }
        byUid = false;   // the same device keeps its ids
      }
      const { map, noKey } = pairsOf(copy, byUid, sameDevice);
      const nowMap = nowP[byUid];
      let compared = 0, cand = 0, moved = 0;
      for (const [key, p] of map) {
        if (!p.scored.size) continue;
        compared++;
        const n = nowMap.get(key);
        const nowCount = n ? n.scored.size : 0;
        if (nowCount >= p.scored.size) continue;
        const lost = [...p.scored].filter(k => !(n && n.scored.has(k)));
        const isMoved = !!n && lost.length > 0 && lost.every(k => n.attempts.has(k));
        if (isMoved) moved++; else cand++;
        let aid, sid;
        if (key.startsWith('u:')) {
          const [au, su] = key.slice(2).split('|');
          aid = aId.has(au) ? aId.get(au) : `${label.split(' ')[0]}#${p.aid}`;
          sid = sId.has(su) ? sId.get(su) : `${label.split(' ')[0]}#${p.sid}`;
        } else { aid = p.aid; sid = p.sid; }
        if (!isNum(aid) && !/#\d+$/.test(S(aid))) aid = '?';
        if (!isNum(sid) && !/#\d+$/.test(S(sid))) { sid = `row ${p.rowId}`; if (!notes.includes('rowid')) notes.push('rowid'); }
        const f = found.get(key);
        const tag = isMoved ? 'moved' : 'cand';
        if (!f) found.set(key, { aid, sid, before: p.scored.size, now: nowCount, copy: label, more: 0, kind: tag });
        else {
          f.more++;
          if (f.kind === 'moved' && tag === 'cand') f.kind = 'cand';
          if (p.scored.size > f.before) { f.before = p.scored.size; f.copy = label; }
        }
      }
      copyLines.push({ label, text: `${compared}/${cand}${moved ? '/' + moved + 'm' : ''}`, line: `${label}: ${compared} pairs compared, ${cand} candidates${moved ? ', ' + moved + ' moved' : ''}${noKey ? `, ${noKey} rows without uid not compared` : ''}` });
    };

    // 1. This device's automatic snapshots
    const bk = await openRO('EngineeringSecondBrain_Backups');
    if (!bk) notRead.push('snapshots (no snapshot database on this device)');
    else {
      const keys = await keysOf(bk, 'backups');
      if (!keys.length) notRead.push('snapshots (none on this device)');
      const snaps = [];
      for (const k of keys) {
        const b = await getOne(bk, 'backups', k);
        if (!b || typeof b.data !== 'string') { notRead.push(`snapshot ${b ? fmt(b.createdAt) : k} (empty)`); continue; }
        let d; try { d = JSON.parse(b.data); } catch (e) { notRead.push(`snapshot ${fmt(b.createdAt)} (unreadable)`); continue; }
        snaps.push({ at: b.createdAt, slot: b.slot, d: { submissions: d.submissions, activities: d.activities, students: d.students, settings: d.settings } });
      }
      bk.close();
      snaps.sort((x, y) => S(x.at).localeCompare(S(y.at)));
      for (const s of snaps) compare(`snapshot ${fmt(s.at)}${s.slot === 'safety' ? ' (safety)' : ''}`, s.d, true);
    }
    const snapLines = copyLines.splice(0);

    // 2. The two Drive sync copies (each device's last upload), downloaded only
    const pw = localStorage.getItem('drive-sync-password');
    const url = localStorage.getItem('webhook_absent') || localStorage.getItem('webhook_wildcat');
    const tok = localStorage.getItem('webhook_token');
    const syncOff = localStorage.getItem('drive-sync-enabled') !== 'true';
    const b64 = t => { const s = atob(t); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
    const decrypt = async (txt, pass) => {
      const p = JSON.parse(txt);
      if (!p.isEncrypted) return txt;
      let salt, iv, data;
      if (p.encoding === undefined) { salt = new Uint8Array(p.salt); iv = new Uint8Array(p.iv); data = new Uint8Array(p.data); }
      else if (p.encoding === 'base64') { salt = b64(p.salt); iv = b64(p.iv); data = b64(p.data); }
      else throw new Error('newer format');
      const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), { name: 'PBKDF2' }, false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));
    };
    const drive = [];
    for (const whose of [other, device]) {
      const label = whose === device ? `${whose} Drive copy (this device's last upload)` : `${whose} Drive copy`;
      if (!pw) { notRead.push(`${label} (no sync password on this device)`); continue; }
      if (!url || !tok) { notRead.push(`${label} (no webhook address or token on this device)`); continue; }
      if (!navigator.onLine) { notRead.push(`${label} (this device is offline)`); continue; }
      let r;
      try {
        // load_from_drive answers with the copy of the device that is NOT the one named
        const resp = await fetch(url, { method: 'POST', body: JSON.stringify({ action: 'load_from_drive', token: tok, requestingDevice: whose === 'iPad' ? 'PC' : 'iPad' }) });
        r = JSON.parse(await resp.text());
      } catch (e) { notRead.push(`${label} (no reply from Google)`); continue; }
      if (!r || r.status === 'no_data') { notRead.push(`${label} (none on Drive)`); continue; }
      if (r.status !== 'success') { notRead.push(`${label} (the script refused: ${/unauthori/i.test(S(r.message)) ? 'unauthorized' : 'error'})`); continue; }
      let d;
      try { d = JSON.parse(await decrypt(r.encryptedData, pw)); } catch (e) { notRead.push(`${label} (could not decrypt)`); continue; }
      drive.push({ label: `${label} uploaded ${fmt(r.timestamp)}`, d, same: whose === device });
    }
    for (const c of drive) compare(c.label, c.d, c.same);

    // The printout: about 15 lines
    if (snapLines.length) {
      out.push(`Snapshots read: ${snapLines.length} (pairs compared/candidates${snapLines.some(l => /m$/.test(l.text)) ? '/moved' : ''})`);
      for (let i = 0; i < snapLines.length; i += 4) out.push('  ' + snapLines.slice(i, i + 4).map(l => `${l.label.replace(/^snapshot /, '')} ${l.text}`).join(' · '));
    }
    copyLines.forEach(l => out.push(l.line + (syncOff ? ' (sync is off on this device)' : '')));
    const list = [...found.values()].sort((x, y) => (x.kind === y.kind ? (y.before - y.now) - (x.before - x.now) : (x.kind === 'cand' ? -1 : 1)));
    const cands = list.filter(f => f.kind === 'cand'), movedL = list.filter(f => f.kind === 'moved');
    const CAP = 5;
    list.slice(0, CAP).forEach(f => out.push(`  assignment ${f.aid} · student ${f.sid}: before ${f.before}, now ${f.now} · ${f.copy}${f.more ? ` (+${f.more} more cop${f.more === 1 ? 'y' : 'ies'})` : ''}${f.kind === 'moved' ? ' · moved to an earlier attempt' : ''}`));
    if (list.length > CAP) out.push(`  … and ${list.length - CAP} more pairs not shown`);
    if (cands.length) out.push(`Candidates: ${cands.length} pairs. A candidate is not proof: a lower count can be your own reset.`);
    else if (!snapLines.length && !copyLines.length) out.push('No copy could be read, so nothing was compared.');
    else out.push('No candidate found in the copies listed.');
    if (movedL.length) out.push(`Moved to an earlier attempt (not lost): ${movedL.length} pairs`);
    if (notes.includes('rowid')) out.push('Note: a student id that is not a plain number is printed as the submission row id.');
    out.push('Not read: ' + (notRead.length ? notRead.join('; ') : 'none'));
  } catch (e) {
    out.push(`Loss check stopped: ${e && e.name ? e.name : 'error'}. Nothing was changed.`);
  }
  const text = out.join('\n');
  console.log(text);
  return text;
})();
