/* Blackout-Kieker · Home-Assistant-Anbindung (schlank nach maggie-app):
 * WebSocket lokal (ws://192.168.1.50) → Fernzugriff (wss über Tailscale), Anmeldung per HA-OAuth
 * (/auth/authorize + /auth/token mit refresh), Long-Lived-Token als Notweg, subscribe_entities,
 * Verlauf per history/history_during_period. Demo-Modus mit Beispielwerten (?demo). */
import { HA, HA_FREQ, HA_IDS, HA_REF, SPEICHER } from './config.js';
import { log, $, esc } from './util.js';

/* Zugang unter app-eigenem Präfix (Prüfung #20); alter Schlüssel 'blackout.ha' wird einmalig übernommen und gelöscht. */
const VKEY = SPEICHER + 'ha.zugang', AKEY = SPEICHER + 'ha.anmeldung', ALTKEY = 'blackout.ha';
let verb = {};
try {
  const alt = localStorage.getItem(ALTKEY);
  if (alt && !localStorage.getItem(VKEY)) localStorage.setItem(VKEY, alt);
  if (alt) localStorage.removeItem(ALTKEY);
  verb = JSON.parse(localStorage.getItem(VKEY) || '{}') || {};
} catch { }
const speichern = () => { try { localStorage.setItem(VKEY, JSON.stringify(verb)); } catch { } };
export const zustand = {};          // entity_id → { state, lc, lu (ms) }
export const verlaufLive = {};      // entity_id → [[ms, wert], …] seit Start (für Median)
export const ha = { status: 'aus', text: 'nicht verbunden', demo: false, art: '' };
let beiAenderung = () => { };
let ws = null, msgId = 1, wartend = {}, neuVersuch = 0, timerNeu, verbTimer, pingTimer, wegNr = 0, angemeldet = false, aboId = null, authNochmal = false, netzfehler = false;
/* Läuft die App als Home-Bildschirm-App (iOS: navigator.standalone)? Dort kehrt die HA-Anmeldung oft nicht in die App zurück (Prüfung #27). */
export const standalone = () => { try { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; } catch { return false; } };

const nurHost = (x) => (x || '').trim().replace(/^(https?|wss?):\/\//, '').replace(/\/.*$/, '');
const hatZugang = () => !!(verb.token || verb.login?.refresh);
const host = () => verb.host || HA.host;
function status(s, text) { ha.status = s; ha.text = text; beiAenderung('status'); }

/* ---------- Anmeldung ---------- */
async function tokenHolen(basis, felder) {
  const r = await fetch(basis + '/auth/token', { method: 'POST', body: new URLSearchParams(felder) });
  if (!r.ok) { const e = new Error('HA antwortet ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
async function zugang(erzwingen) {
  netzfehler = false;
  if (!verb.login) return verb.token;
  const L = verb.login; if (!erzwingen && L.access && L.ablauf - Date.now() > 60000) return L.access;
  try {
    const j = await tokenHolen(L.basis, { grant_type: 'refresh_token', refresh_token: L.refresh, client_id: L.client });
    L.access = j.access_token; L.ablauf = Date.now() + (j.expires_in || 1800) * 1000; speichern(); log('info', 'HA-Anmeldung erneuert');
  } catch (e) {
    log('warn', 'HA-Anmeldung erneuern: ' + e.message);
    if (e.status === 400 || e.status === 403) { verb.login = null; speichern(); return null; }
    if (!e.status) { netzfehler = true; return null; } // Netzfehler: kein abgelaufenes Token schicken (Prüfung #28)
  }
  return L.access;
}
function anmeldeBasis(h, fern) { return location.protocol === 'https:' ? 'https://' + (fern || h) : 'http://' + h; }
export function anmelden(h, fern) {
  const basis = anmeldeBasis(h, fern), client = location.origin + '/', zurueck = location.origin + location.pathname;
  const zufall = new Uint8Array(16); crypto.getRandomValues(zufall);
  const state = [...zufall].map((b) => b.toString(16).padStart(2, '0')).join('');
  // localStorage statt sessionStorage: im Home-Bildschirm-Modus kann die Rückleitung in einem neuen Fenster landen
  try { localStorage.setItem(AKEY, JSON.stringify({ state, basis, client, host: h, fern, t: Date.now() })); } catch { }
  log('info', 'Weiter zur HA-Anmeldung bei ' + basis);
  location.href = `${basis}/auth/authorize?response_type=code&client_id=${encodeURIComponent(client)}&redirect_uri=${encodeURIComponent(zurueck)}&state=${state}`;
}
async function anmeldungAbschliessen() {
  const q = new URLSearchParams(location.search); const code = q.get('code'), fehler = q.get('error');
  if (!code && !fehler) return false;
  let a = null; try { a = JSON.parse(localStorage.getItem(AKEY) || 'null'); localStorage.removeItem(AKEY); } catch { }
  history.replaceState(null, '', location.pathname + location.hash);
  if (fehler) { log('fehler', 'HA-Anmeldung abgebrochen: ' + fehler); status('fehler', 'Anmeldung abgebrochen'); return true; }
  if (!a || a.state !== q.get('state') || Date.now() - (a.t || 0) > 15 * 60e3) { log('fehler', 'HA-Anmeldung: Rückmeldung passt nicht (state)' + (standalone() ? ' – Home-Bildschirm-App: bitte Token-Notweg nutzen' : '')); status('fehler', 'Anmeldung fehlgeschlagen'); return true; }
  try {
    const j = await tokenHolen(a.basis, { grant_type: 'authorization_code', code, client_id: a.client });
    verb = { host: a.host, fern: a.fern, login: { access: j.access_token, refresh: j.refresh_token, ablauf: Date.now() + (j.expires_in || 1800) * 1000, basis: a.basis, client: a.client } };
    speichern(); log('info', 'Bei HA angemeldet (' + a.host + ')'); verbinden();
  } catch (e) { log('fehler', 'HA-Anmeldung abschließen: ' + e.message); status('fehler', 'Anmeldung fehlgeschlagen'); }
  return true;
}
export function tokenSetzen(h, fern, token) { verb = { host: nurHost(h) || HA.host, fern: nurHost(fern), token: token.trim() }; speichern(); log('info', 'HA-Token gespeichert'); ha.demo = false; verbinden(); }
export function abmelden() { trennen(); verb = {}; speichern(); status('aus', 'nicht verbunden'); log('info', 'HA-Zugang gelöscht'); }
export const einstellungen = () => ({ host: verb.host || HA.host, fern: verb.fern ?? HA.fern, angemeldet: hatZugang() });

/* ---------- Verbindung ---------- */
function wege() {
  const fern = nurHost(verb.fern ?? HA.fern);
  if (location.protocol === 'https:') return fern ? [{ url: 'wss://' + fern + '/api/websocket', art: 'fern', host: fern }] : [];
  const w = [{ url: 'ws://' + host() + '/api/websocket', art: 'lokal', host: host() }];
  if (fern) w.push({ url: 'wss://' + fern + '/api/websocket', art: 'fern', host: fern });
  return w;
}
function trennen() {
  clearTimeout(timerNeu); clearTimeout(verbTimer); clearInterval(pingTimer);
  const alt = ws; ws = null;
  if (alt) { alt.onopen = alt.onmessage = alt.onclose = alt.onerror = null; try { alt.close(); } catch { } }
  for (const id in wartend) { wartend[id].nein(new Error('Verbindung getrennt')); delete wartend[id]; }
}
function naechsterWeg(grund) { const n = wege().length; if (wegNr + 1 < n) { wegNr++; log('info', grund + ' – versuche ' + wege()[wegNr].host); verbinden(true); } else { wegNr = 0; spaeterNeu(); } }
function spaeterNeu() { clearTimeout(timerNeu); const sek = Math.min(60, 2 ** Math.min(neuVersuch++, 6)); timerNeu = setTimeout(verbinden, sek * 1000); }
export function verbinden(weiter) {
  if (ha.demo) return;
  if (!hatZugang()) { status('aus', 'nicht angemeldet'); return; }
  trennen(); if (!weiter) wegNr = 0;
  const alle = wege(); if (!alle.length) { status('fehler', 'kein Weg (https-Seite braucht Tailscale-Adresse)'); return; }
  const weg = alle[wegNr] || alle[0]; angemeldet = false; ha.art = weg.art;
  status('warte', weg.art === 'fern' ? 'verbinde fern …' : 'verbinde lokal …'); log('info', 'HA: verbinde mit ' + weg.url);
  let s; try { s = new WebSocket(weg.url); } catch (e) { log('fehler', 'HA-WebSocket: ' + e.message); return naechsterWeg(weg.host + ' ungültig'); }
  ws = s;
  const frist = alle.length > 1 && weg.art === 'lokal' ? 3500 : 8000;
  verbTimer = setTimeout(() => { if (s === ws && !angemeldet) { log('warn', 'HA: keine Antwort von ' + weg.host); trennen(); naechsterWeg(weg.art === 'lokal' ? 'Heimnetz nicht erreichbar' : 'Fernzugriff nicht erreichbar'); } }, frist);
  s.onmessage = (ev) => { if (s !== ws) return; let m; try { m = JSON.parse(ev.data); } catch { return; } empfangen(m); };
  s.onclose = (ev) => { if (s !== ws) return; const warAn = angemeldet; trennen(); status('fehler', 'getrennt'); log('warn', 'HA getrennt (Code ' + ev.code + ')'); if (warAn) spaeterNeu(); else naechsterWeg(weg.host + ' nicht erreichbar'); };
  s.onerror = () => { if (s === ws) log('fehler', 'HA-WebSocket-Fehler zu ' + weg.host); };
}
function senden(m, frist = 15000) {
  return new Promise((ok, nein) => {
    if (!ws || ws.readyState !== 1) return nein(new Error('nicht verbunden'));
    m.id = msgId++; const id = m.id; wartend[id] = { ok, nein, typ: m.type }; ws.send(JSON.stringify(m));
    if (frist) setTimeout(() => { if (wartend[id]) { delete wartend[id]; nein(new Error('Zeitüberschreitung')); } }, frist);
  });
}
let letztePong = 0;
function empfangen(m) {
  if (m.type === 'auth_required') { const sock = ws; zugang().then((t) => { if (ws !== sock) return; if (!t) { trennen(); if (netzfehler) { status('fehler', 'HA nicht erreichbar'); return spaeterNeu(); } return status('fehler', 'Anmeldung abgelaufen'); } sock.send(JSON.stringify({ type: 'auth', access_token: t })); }); }
  else if (m.type === 'auth_invalid') {
    trennen(); log('fehler', 'HA-Anmeldung abgelehnt: ' + (m.message || ''));
    if (verb.login && !authNochmal) { authNochmal = true; zugang(true).then((t) => t ? verbinden() : status('fehler', 'Anmeldung abgelaufen')); return; }
    status('fehler', 'Anmeldung abgelehnt');
  } else if (m.type === 'auth_ok') {
    clearTimeout(verbTimer); neuVersuch = 0; angemeldet = true; authNochmal = false;
    log('info', 'HA angemeldet ' + (m.ha_version || '') + (ha.art === 'fern' ? ' · Fernzugriff' : ' · lokal'));
    status('ok', ha.art === 'fern' ? 'verbunden · fern' : 'verbunden');
    aboId = msgId; const sock = ws;
    senden({ type: 'subscribe_entities', entity_ids: HA_IDS }, 0).catch((e) => { if (ws !== sock) return; log('fehler', 'HA-Abo: ' + e.message); });
    letztePong = Date.now();
    pingTimer = setInterval(() => { if (Date.now() - letztePong > 60000) { log('warn', 'HA: keine Antwort, neu verbinden'); verbinden(); return; } senden({ type: 'ping' }, 10000).then(() => { letztePong = Date.now(); }).catch(() => { }); }, 25000);
    beiAenderung('verbunden');
  } else if (m.type === 'event' && m.id === aboId) { letztePong = Date.now(); paket(m.event); }
  else if (m.type === 'result' || m.type === 'pong') {
    letztePong = Date.now(); const w = wartend[m.id]; if (!w) return;
    if (w.typ === 'subscribe_entities') { if (!m.success) { delete wartend[m.id]; w.nein(new Error(m.error?.message || 'Fehler')); } return; }
    delete wartend[m.id];
    if (m.type === 'pong' || m.success) w.ok(m.result); else w.nein(new Error(m.error?.message || 'Fehler'));
  }
}
/* lc = last_changed, lu = last_updated (ms). „Veraltet“ richtet sich nach lu (Prüfung #13). */
function merke(id, state, lc, lu) {
  zustand[id] = { state, lc, lu: Math.max(lc || 0, lu || 0) };
  const v = parseFloat(state); if (!isFinite(v)) return;
  const r = verlaufLive[id] || (verlaufLive[id] = []); r.push([lc, v]); if (r.length > 400) r.splice(0, r.length - 400);
}
function paket(ev) {
  const ms = (x) => (x ? x * 1000 : null);
  if (ev.a) for (const id in ev.a) { const x = ev.a[id]; merke(id, x.s, ms(x.lc) ?? Date.now(), ms(x.lu)); }
  if (ev.c) for (const id in ev.c) {
    const d = ev.c[id]['+']; if (!d) continue;
    if ('s' in d) merke(id, d.s, ms(d.lc) ?? ms(d.lu) ?? Date.now(), ms(d.lu));
    else if (zustand[id] && (d.lu || d.lc)) zustand[id].lu = Math.max(zustand[id].lu || 0, ms(d.lu) || 0, ms(d.lc) || 0); // nur Attribute/Zeit geändert
  }
  if (ev.r) for (const id of ev.r) delete zustand[id];
  beiAenderung('werte');
}

/* Verlauf der letzten Stunden: { entity_id: [[ms, wert], …] } */
export async function historie(stunden = 24) {
  const ids = HA_IDS;
  if (ha.demo) return demoHistorie(ids, stunden);
  const start = new Date(Date.now() - stunden * 3600e3).toISOString();
  const res = await senden({ type: 'history/history_during_period', start_time: start, end_time: new Date().toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false }, 60000);
  const aus = {};
  for (const id of ids) aus[id] = (res?.[id] || []).map((p) => [Math.round((p.lu ?? p.lc ?? 0) * 1000), parseFloat(p.s)]).filter((p) => isFinite(p[1]));
  return aus;
}

/* ---------- Demo ---------- */
function demoWert(i, t) { const basis = 50 + 0.018 * Math.sin(t / 9e5 + i) + 0.006 * Math.sin(t / 7e4 * (i + 1)); return +(basis + (i === 0 && Math.random() < 0.05 ? 0.07 : 0)).toFixed(3); }
function demoHistorie(ids, stunden) {
  const aus = {}; const jetzt = Date.now();
  ids.forEach((id, i) => { const schritt = i === 0 ? 60e3 : 300e3; const r = []; for (let t = jetzt - stunden * 3600e3; t <= jetzt; t += schritt) { if (i === 2) { const h = new Date(t).getHours(); if (h < 7 || h > 16) continue; } r.push([t, demoWert(i, t)]); } aus[id] = r; });
  return aus;
}
export function demoStarten() {
  ha.demo = true; trennen(); log('info', 'Demo-Modus: Home-Assistant-Werte sind Beispielwerte');
  const fuelle = () => { const t = Date.now(); HA_FREQ.forEach((f, i) => { const alt = i === 3 ? t - 50 * 60e3 : t; if (i === 3 && zustand[f.id]) return; merke(f.id, String(demoWert(i, t)), alt); }); const m = demoWert(5, t); merke(HA_REF.mittel, String(m), t); merke(HA_REF.min, String(+(m - 0.011).toFixed(4)), t); merke(HA_REF.max, String(+(m + 0.012).toFixed(4)), t); merke(HA_REF.zeit, new Date(t - 75e3).toISOString(), t); beiAenderung('werte'); };
  fuelle(); setInterval(fuelle, 10000);
  status('demo', 'Demo – Beispielwerte');
}

/* ---------- Start ---------- */
export async function haStart(hoerer) {
  beiAenderung = hoerer;
  if (new URLSearchParams(location.search).has('demo')) return demoStarten();
  if (await anmeldungAbschliessen()) return;
  if (hatZugang()) verbinden(); else status('aus', 'nicht angemeldet');
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !ha.demo && hatZugang() && (!ws || ws.readyState > 1)) { neuVersuch = 0; verbinden(); } });
}

/* Einrichtungs-Formular (im Bereich „Mehr“) */
export function formular(el, fertig) {
  const e = einstellungen();
  const sa = standalone();
  el.innerHTML = `<div class="hinweis warn"><b>Wichtig:</b> Für die Anmeldung einen eigenen HA-Benutzer ohne Admin-Rechte verwenden. Der gespeicherte Zugang hat alle Rechte des Benutzers – die App selbst liest nur.</div>
    <p>Die App liest nur die vier Frequenz-Sensoren (nichts wird in Home Assistant verändert). Lokal geht es direkt ins Heimnetz, unterwegs über Tailscale. Die Anmeldung bleibt nur auf diesem Gerät.</p>
    <label for="ha-host">Adresse im Heimnetz</label><input id="ha-host" value="${esc(e.host)}" autocapitalize="off" autocorrect="off" spellcheck="false">
    <label for="ha-fern">Fernzugriff (Tailscale, leer = aus)</label><input id="ha-fern" value="${esc(e.fern || '')}" autocapitalize="off" autocorrect="off" spellcheck="false">
    ${sa ? `<div class="hinweis"><b>Home-Bildschirm-App:</b> Hier kehrt die Anmeldung über die HA-Seite oft nicht in die App zurück (sie landet in Safari). Darum bitte den <b>Token-Weg unten</b> nutzen.</div>` : ''}
    <div class="reihe"><button class="knopf ${sa ? '' : 'haupt'}" id="ha-login">${sa ? 'Anmeldung über HA-Seite versuchen' : 'Bei Home Assistant anmelden'}</button>${e.angemeldet ? '<button class="knopf" id="ha-aus">Abmelden</button>' : ''}<a class="knopf" href="?demo">Demo ansehen</a></div>
    <details id="ha-token-box" ${sa ? 'open' : ''}><summary><b>Token einfügen${sa ? ' (empfohlen auf dem iPhone-Home-Bildschirm)' : ' (Notweg, z. B. iPhone-Home-Bildschirm)'}</b></summary>
      <p class="klein">Mit dem Nicht-Admin-Benutzer in Home Assistant anmelden → Profil → Sicherheit → „Langlebige Zugriffstoken“ → erstellen, hier einfügen.</p>
      <label for="ha-token">Token</label><textarea id="ha-token" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="eyJ…"></textarea>
      <button class="knopf ${sa ? 'haupt' : ''}" id="ha-tok">Mit Token verbinden</button></details>
    <p class="klein">Andere Adressen als die voreingestellten müssen in der Content-Security-Policy (index.html) ergänzt werden.</p>`;
  const werte = () => [nurHost($('#ha-host', el).value) || HA.host, nurHost($('#ha-fern', el).value)];
  $('#ha-login', el).onclick = () => { const [h, f] = werte(); anmelden(h, f); };
  $('#ha-tok', el).onclick = () => { const t = $('#ha-token', el).value.trim(); if (!t) return; const [h, f] = werte(); tokenSetzen(h, f, t); fertig?.(); };
  const aus = $('#ha-aus', el); if (aus) aus.onclick = () => { abmelden(); fertig?.(); };
}
