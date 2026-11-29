/* Blackout-Kieker · Oberfläche. Zeigt Ist-Werte und Indikatoren mit offener Ampel – keine Wahrscheinlichkeiten. */
import { VERSION, AENDERUNGEN, HA_FREQ, HA_REF, VERALTET_MIN, SCHWELLEN, EBENEN, EREIGNISSE, ART_SYMBOL, CHECKLISTE, SMARD, ORTE_WETTER } from './config.js';
import { $, esc, log, logEintraege, logLeeren, aufLog, versuch, zahl, gw, zeit, alter, mittel, STUFEN, badge, belegMarke, keineDaten, linie, balken, heatmap, holeJSON } from './util.js';
import { MAX_ALTER, istAlt, stufeAus, freqAuswertung, haAuswertung, glaetteVerlauf, preisJetzt, dwdAuswertung, kpAuswertung, gesamtAmpel } from './logik.js';
import { ev, lokal, smardStunden, wochenMatrix, wetterOrte, dunkelflaute, kpIndex, dwdWarnungen, warnungenFuer } from './daten.js';
import { haStart, ha, zustand, verlaufLive, historie, formular } from './ha.js';
import { markdown } from './md.js';

$('#version').textContent = 'v' + VERSION;
document.title = 'Blackout-Kieker v' + VERSION;
log('info', 'App gestartet v' + VERSION);

/* ---------------- Zustand ---------------- */
const D = {};             // Ergebnisse: name → { ok, d, grund }
let ebene = 'ohv'; try { ebene = localStorage.getItem('blackout.ebene') || 'ohv'; } catch { }
if (!EBENEN[ebene]) ebene = 'ohv';
let seite = 'lage';
let heatArt = 'residual';
let haHist = null, haHistZeit = 0, haHistGrund = '';

/* ---------------- Laden ---------------- */
const QUELLEN = {
  strom: () => ev('strom'), evFreq: () => ev('frequenz'), gas: () => ev('gas_speicher'), reichweite: () => ev('reichweite'),
  ausland: () => ev('auslandseinfluss'), faktoren: () => ev('faktoren_extra'), wetter: () => ev('wetter'), evMeta: () => ev('meta'),
  freq: () => lokal('frequenz_heute'), mix: () => lokal('strommix'), cbpf: () => lokal('cbpf'), signal: () => lokal('signal'),
  prognose: () => lokal('prognose'), inst: () => lokal('installiert'), robFehler: () => lokal('fehler'), robMeta: () => lokal('meta'),
  smardLast: () => smardStunden(SMARD.last, 10), smardRes: () => smardStunden(SMARD.residual, 10),
  orte: () => wetterOrte(), kp: () => kpIndex(), dwd: () => dwdWarnungen(),
};
let laeuft = false;
async function laden() {
  if (laeuft) return; laeuft = true; $('#neu').disabled = true;
  await Promise.all(Object.entries(QUELLEN).map(async ([k, f]) => { D[k] = await versuch(f); planeZeichnen(); }));
  laeuft = false; $('#neu').disabled = false; log('info', 'Datenabruf fertig: ' + Object.values(D).filter((x) => x.ok).length + '/' + Object.keys(QUELLEN).length + ' Quellen ok');
}
const ok = (k) => D[k]?.ok ? D[k].d : null;
const grund = (k) => D[k] ? (D[k].ok ? '' : D[k].grund) : 'lädt …';
let zTimer; function planeZeichnen() { clearTimeout(zTimer); zTimer = setTimeout(zeichnen, 60); }

/* ---------------- Indikatoren ---------------- */
/* Frequenz-Referenz: Energy-Charts (1-min-Mittel) bevorzugt, sonst Energieversorgung-App (ein Einzelwert). */
/* Referenz über Home Assistant (REST-Sensor, jede Minute): bevorzugt, wenn frisch (≤ 10 min seit letzter Abfrage). */
function freqRefHA() {
  if (!(ha.status === 'ok' || ha.demo)) return null;
  const z = zustand[HA_REF.mittel]; if (!z) return null;
  const hz = parseFloat(z.state); if (!isFinite(hz) || Date.now() - z.lu > 10 * 60e3) return null;
  const roh = [...(haHist?.[HA_REF.mittel] || []), ...(verlaufLive[HA_REF.mittel] || [])].sort((a, b) => a[0] - b[0]);
  const minuten = []; for (const [ms, v] of roh) { const t = Math.round(ms / 1000); if (!minuten.length || t - minuten[minuten.length - 1][0] >= 30) minuten.push([t, v, v, v]); }
  if (!minuten.length) minuten.push([Math.round(z.lu / 1000), hz, hz, hz]);
  const l = minuten[minuten.length - 1]; const mn = parseFloat(zustand[HA_REF.min]?.state), mx = parseFloat(zustand[HA_REF.max]?.state);
  if (isFinite(mn)) l[2] = mn; if (isFinite(mx)) l[3] = mx;
  const a = freqAuswertung(minuten, { unix: l[0], hz });
  const mt = Date.parse(zustand[HA_REF.zeit]?.state);
  return a && { ...a, live: true, messzeit: isFinite(mt) ? mt : null, quelle: 'Energy-Charts (DE-Freiburg) über Home Assistant, jede Minute' + (isFinite(mt) ? `, Messwert ${zeit(mt, false)}` : '') + (ha.demo ? ' (Demo)' : '') };
}
function freqRef() {
  const h = freqRefHA(); if (h) return h;
  const f = ok('freq');
  if (f?.letzter) { const a = freqAuswertung(f.minuten, f.letzter); if (a) return { ...a, quelle: 'Energy-Charts (Fraunhofer ISE), DE-Freiburg' }; }
  const e = ok('evFreq');
  if (e?.hz) {
    const t = Date.parse(e.stand); const a = freqAuswertung([], { unix: t / 1000, hz: e.hz });
    return { ...a, quelle: 'Energieversorgung-App (netzfrequenz.info, inoffiziell, nur Einzelwert)' };
  }
  return null;
}
function haWerte() { return HA_FREQ.map((f) => haAuswertung(f, zustand[f.id], verlaufLive[f.id], Date.now(), VERALTET_MIN)); }

const ERKL = {
  freq: 'Wie gut Erzeugung und Verbrauch gerade im Gleichgewicht sind. 1000 mHz = 1 Hz; unter 100 mHz Abweichung ist ruhig.',
  preis: 'Großhandelspreis für Strom. Sehr hohe Preise zeigen Knappheit, nicht Ausfall.',
  dunkel: 'Wenig Wind und Sonne über lange Zeit („Dunkelflaute“) – dann müssen Kraftwerke, Speicher und Importe einspringen.',
  gas: 'Gasvorrat im Speicher. Kein direkter Stromwert.',
  kp: 'Stärke von Sonnenstürmen (0–9). Sehr starke Stürme können Netze stören.',
  dwd: 'Amtliche Wetterwarnungen (Sturm, Gewitter, Eis) für das gewählte Gebiet.',
};
const veraltetText = (t) => `veraltet (Stand ${t ? zeit(t) : '–'}, ${alter(t)})`;

function indikatoren() {
  const L = []; const jetzt = Date.now();
  // Frequenz: nur anhaltende Abweichung (1-min-Mittel, ≥ 2 Minuten in Folge); Spitzen getrennt
  const r = freqRef();
  if (!r) L.push({ key: 'freq', name: 'Netzfrequenz', stufe: 'grau', text: 'keine Referenzdaten: ' + (grund('freq') || grund('evFreq')) });
  else if (r.alt) L.push({ key: 'freq', name: 'Netzfrequenz', stufe: 'grau', badgeText: 'veraltet', text: 'Referenz ' + veraltetText(r.t) });
  else L.push({ key: 'freq', name: 'Netzfrequenz', stufe: r.stufe, text: (r.maxMittel != null ? `größte anhaltende Abweichung ${zahl(Math.round(r.maxMittel / 10) * 10, 0)} mHz (1-min-Mittel, 15 min vor Stand ${zeit(r.t, false)})` : `Einzelwert Δ ${zahl(Math.abs(r.hz - 50) * 1000, 0)} mHz, Stand ${zeit(r.t, false)}`) + (r.spitzeEinzeln ? ` · Spitze ${zahl(r.spitze, 0)} mHz (1 s, einzeln – zählt nicht)` : '') });
  // Preis (letzter Preispunkt ≤ jetzt, höchstens 2 h alt)
  const s = ok('strom'); const pj = s ? preisJetzt(s.preis_verlauf, jetzt) : null;
  if (!s) L.push({ key: 'preis', name: 'Börsenpreis', stufe: 'grau', text: grund('strom') });
  else if (!pj || pj.alt) L.push({ key: 'preis', name: 'Börsenpreis', stufe: 'grau', badgeText: 'veraltet', text: 'letzter Preispunkt ' + veraltetText(pj?.t ?? s.daten_stand_ms) });
  else L.push({ key: 'preis', name: 'Börsenpreis', stufe: stufeAus(pj.preis, 300, 600), text: `${zahl(pj.preis, 0)} €/MWh (Stunde ab ${zeit(pj.t, false)})` });
  // Dunkelflaute (nächste 2–3 Tage)
  const df = dunkelErgebnis();
  if (!df.ok) L.push({ key: 'dunkel', name: 'Dunkelflaute', stufe: 'grau', text: df.grund });
  else if (df.alt) L.push({ key: 'dunkel', name: 'Dunkelflaute', stufe: 'grau', badgeText: 'veraltet', text: 'Wettervorhersage ' + veraltetText(df.d.stunden[0]?.t) });
  else {
    const naechste = df.d.tage.slice(0, 3); const sch = naechste.reduce((a, x) => STUFEN[x.stufe].rang > STUFEN[a].rang ? x.stufe : a, 'gruen');
    L.push({ key: 'dunkel', name: 'Dunkelflaute', stufe: sch, text: `nächste 2–3 Tage: längste Folge mit Wind + Sonne < 20 % der Last etwa ${Math.max(...naechste.map((x) => x.maxLauf))} h (grob geschätzt)` });
  }
  // Gas: eigene Ampel; in der Gesamtampel höchstens Gelb und nur mit Text
  const gi = gasIndikator();
  L.push({ key: 'gas', name: 'Gasspeicher (Hintergrund)', stufe: gi.stufe, badgeText: gi.badgeText, text: gi.kurz, deckel: 'gelb' });
  // Kp (nur 3-h-Kp)
  const kp = ok('kp'); const ka = kp ? kpAuswertung(kp.reihe, kp.jetzt, jetzt) : null;
  if (!ka) L.push({ key: 'kp', name: 'Weltraumwetter', stufe: 'grau', text: grund('kp') || 'keine Kp-Werte' });
  else if (ka.alt) L.push({ key: 'kp', name: 'Weltraumwetter', stufe: 'grau', badgeText: 'veraltet', text: '3-h-Kp ' + veraltetText(ka.t) });
  else L.push({ key: 'kp', name: 'Weltraumwetter', stufe: ka.stufe, text: `Kp ${zahl(ka.kp, 1)} (3 h)` + (ka.schaetzung != null ? ` · Schätzung jetzt ${zahl(ka.schaetzung, 1)}` : '') });
  // DWD: nur gültige Warnungen zählen; künftige separat
  const dwd = ok('dwd');
  if (!dwd) L.push({ key: 'dwd', name: 'Unwetter (DWD)', stufe: 'grau', text: grund('dwd') });
  else {
    const a = dwdAuswertung(warnungenFuer(dwd, ebene), dwd.zeit, jetzt);
    if (a.alt) L.push({ key: 'dwd', name: 'Unwetter (DWD)', stufe: 'grau', badgeText: 'veraltet', text: 'Warnliste ' + veraltetText(dwd.zeit) });
    else L.push({ key: 'dwd', name: 'Unwetter (DWD)', stufe: a.stufe, text: a.gelten.length ? `${a.gelten.length} gültige Warnung(en) ${EBENEN[ebene].name}, höchste Stufe ${a.max}` : `keine gültige Warnung für ${EBENEN[ebene].name}` });
    if (!a.alt && a.angekuendigt.length) L.push({ key: 'dwdAnk', name: 'Unwetter angekündigt', stufe: 'info', badgeText: 'angekündigt', nurInfo: true, text: `${a.angekuendigt.length} Warnung(en) ab ${zeit(a.erstAnk)}, höchste Stufe ${a.maxAnk} – zählt erst, wenn sie gilt` });
  }
  return L;
}

/* Gas-Ampel (eigene Anzeige). Prüfung #6/#7/#8/#34/#35. */
const rundTage = (n) => n == null ? '–' : n >= 75 ? `rund ${Math.round(n / 30)} Monate` : n >= 45 ? `rund ${Math.round(n / 7)} Wochen` : `rund ${Math.round(n / 5) * 5} Tage`;
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
function ungefaehr(iso) { if (!iso) return '–'; const d = new Date(iso); if (!isFinite(d)) return '–'; const t = d.getDate(); return `${t <= 10 ? 'Anfang' : t <= 20 ? 'Mitte' : 'Ende'} ${MONATE[d.getMonth()]}`; }
function gasIndikator() {
  const rw = ok('reichweite')?.deutschland, g = ok('gas')?.deutschland;
  if (!rw) return { stufe: 'grau', kurz: grund('reichweite') || 'keine Daten', lang: '' };
  const gastag = g?.gastag ? Date.parse(g.gastag) : Date.parse(ok('reichweite')?.stand);
  if (istAlt(gastag, MAX_ALTER.gas)) return { stufe: 'grau', badgeText: 'veraltet', kurz: 'Speicherdaten ' + veraltetText(gastag), lang: '' };
  const z = rw.ziel || {}; let stufe = 'gruen';
  let kurz = `Füllstand ${zahl(rw.fuellstand_prozent, 0)} % – kein direkter Hinweis auf Stromausfall.`;
  if (rw.tage_aktuell != null && rw.tage_aktuell < 30) { stufe = 'rot'; kurz = `Gasspeicher sehr niedrig (Reichweite ${rundTage(rw.tage_aktuell)}) – kein direkter Stromwert.`; }
  else if (z.tage_bis_marke != null && z.tage_bis_stichtag != null && z.tage_bis_marke < z.tage_bis_stichtag) { stufe = 'gelb'; kurz = `Gasspeicher ${zahl(rw.fuellstand_prozent, 0)} %; bei gleichbleibender Ausspeicherung etwa ${ungefaehr(z.marke_ca_datum)} unter 30 % (grob geschätzt) – kein direkter Hinweis auf Stromausfall.`; }
  return { stufe, kurz };
}

let dfCache = null, dfSchluessel = '';
function dunkelErgebnis() {
  const orte = ok('orte'), last = ok('smardLast');
  if (!orte) return { ok: false, grund: 'Open-Meteo: ' + grund('orte') };
  if (!last) return { ok: false, grund: 'Lastprofil SMARD: ' + grund('smardLast') };
  const i = ok('inst')?.werte; const inst = i ? { won: i['Wind onshore'], woff: i['Wind offshore'], pv: i['Solar AC'] ?? i['Solar DC'] } : { won: 72, woff: 11.7, pv: 120 };
  const mix = ok('mix'); const strom = ok('strom');
  let ist = null;
  if (mix?.werte) ist = { wind_mw: (mix.werte.wind_onshore || 0) + (mix.werte.wind_offshore || 0), solar_mw: mix.werte.solar || 0, last_mw: mix.werte.last, t: mix.zeit * 1000 };
  else if (strom?.erzeugung_mw) { const e = strom.erzeugung_mw; ist = { wind_mw: (e['Wind onshore'] || 0) + (e['Wind offshore'] || 0), solar_mw: e.Photovoltaik || 0, last_mw: strom.verbrauch_mw, t: strom.daten_stand_ms }; }
  if (ist && istAlt(ist.t, 6 * 3600e3)) ist = null; // keine Kalibrierung mit alten Ist-Werten
  const key = [orte[0].hourly.time[0], last.length, ist?.t, !!i].join('|');
  if (key !== dfSchluessel) { try { dfCache = { ok: true, d: dunkelflaute(orte, inst, wochenMatrix(last), ist), instQuelle: i ? 'Energy-Charts ' + (ok('inst').monat || '') : 'Ersatzwerte (unbestätigt)' }; } catch (e) { dfCache = { ok: false, grund: 'Rechnung: ' + e.message }; log('fehler', 'Dunkelflaute-Rechnung: ' + e.message); } dfSchluessel = key; }
  if (dfCache?.ok) dfCache.alt = istAlt(dfCache.d.stunden[0]?.t, MAX_ALTER.dunkel);
  return dfCache;
}

/* ---------------- Seiten ---------------- */
const kachel = (titel, inhalt, extra = '') => `<div class="kachel"><h3>${titel}${extra ? `<span class="rechts">${extra}</span>` : ''}</h3>${inhalt}</div>`;
const sicher = (name, fn) => { try { return fn(); } catch (e) { log('fehler', `Anzeige ${name}: ${e.message}`); return kachel(esc(name), keineDaten('Anzeigefehler: ' + e.message)); } };
const standText = (iso, quelle) => `<div class="stand">Stand ${iso ? zeit(typeof iso === 'number' ? iso : Date.parse(iso)) : '–'}${quelle ? ' · ' + esc(quelle) : ''}</div>`;

/* Startseite: das Wichtigste auf einen Blick (Kacheln), Details eine Ebene tiefer. */
const IKON = {
  freq: '<path d="M2 12c2.5-7 5-7 7.5 0s5 7 7.5 0 3.5-5 5-3"/>',
  haus: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>',
  preis: '<path d="M17 6.5A7 7 0 1 0 17 17.5"/><path d="M4 10h9M4 14h9"/>',
  dunkel: '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.2 11 3.5 3.5 0 0 0 7 18z"/>',
  gas: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.5 2-5 .8 1.5 1.5 2 2.5 2.2C11 8 11 5.5 12 3z"/>',
  ausland: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  kp: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  dwd: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  vorsorge: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
};
const ikon = (k) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${IKON[k]}</svg>`;
const PFEIL = '<svg class="pfeil" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 5l7 7-7 7"/></svg>';
let fliesenNr = 0, warumOffen = false;
document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('warum-box')) warumOffen = e.target.open; }, true);
function fliese({ ziel, unterZiel, ikonK, titel, wert, einheit = '', unter = '', stufe = 'grau', extra = '', breit = false }) {
  const i = fliesenNr++;
  return `<a class="fliese ${stufe}${breit ? ' breit' : ''}" href="#${ziel}"${unterZiel ? ` data-unter="${unterZiel}"` : ''} style="--i:${i}">
    <div class="lbl">${ikon(ikonK)}${esc(titel)}<span class="punkt" role="img" aria-label="${esc(STUFEN[stufe]?.text || '')}"></span></div>
    <div class="wert">${wert}${einheit ? `<small>${einheit}</small>` : ''}</div>${extra}<div class="unter">${unter}</div>${PFEIL}</a>`;
}

function seiteLage() {
  fliesenNr = 0;
  const ind = indikatoren(); const G = gesamtAmpel(ind); const gesamt = G.stufe; const I = (k) => ind.find((x) => x.key === k) || { stufe: 'grau', text: '' };
  const E = EBENEN[ebene];
  const T = { gruen: 'Alles ruhig', gelb: 'Etwas auffällig', rot: 'Stark auffällig', grau: 'Daten fehlen' };
  const held = `<div class="held">
    <div class="ring ${gesamt}" aria-hidden="true"><i></i><i></i><b>${STUFEN[gesamt].sym}</b></div>
    <div class="titel">${G.unvollstaendig ? 'Unvollständig' : esc(T[gesamt] || STUFEN[gesamt].text)}</div>
    <div class="zusatz">${G.unvollstaendig ? 'Zu wenige aktuelle Daten für eine Gesamtaussage' : `${G.k} von ${G.n} Anzeigen aktuell · keine Wahrscheinlichkeit`}</div>
    <div class="ebenen" role="group" aria-label="Gebiet">${Object.entries(EBENEN).map(([k, e]) => `<button data-ebene="${k}" aria-pressed="${k === ebene}" class="${k === ebene ? 'an' : ''}">${esc(e.name)}</button>`).join('')}</div></div>`;
  // Frequenz
  const r = freqRef(); const fi = I('freq');
  const fFl = fliese({ ziel: 'netz', ikonK: 'freq', titel: 'Netzfrequenz', stufe: fi.stufe, wert: r ? zahl(r.hz, 3) : '–', einheit: 'Hz',
    extra: r ? `<div class="mini-band"><i style="left:${Math.max(2, Math.min(98, 50 + (r.hz - 50) / 0.25 * 48))}%"></i></div>` : '',
    unter: r ? `Δ ${zahl(Math.round((r.hz - 50) * 1000), 0)} mHz · Stand ${zeit(r.t, false)}${r.alt ? ' · veraltet' : ''}` : 'keine Referenz' });
  // Zuhause (HA)
  const haW = haWerte(); const da = haW.filter((w) => w.hz != null && !w.veraltet); const hz = haW[0];
  const haStufe = ha.demo ? 'info' : ha.status !== 'ok' ? 'grau' : da.some((w) => w.anhaltend) ? 'gelb' : da.length ? 'gruen' : 'grau';
  const hFl = fliese({ ziel: 'netz', ikonK: 'haus', titel: ha.demo ? 'Zuhause (Demo)' : 'Zuhause', stufe: haStufe,
    wert: hz?.hz != null ? zahl(hz.hz, 2) : '–', einheit: 'Hz',
    unter: ha.status === 'ok' || ha.demo ? `${da.length} von ${haW.length} Wechselrichtern aktuell` : 'Home Assistant nicht verbunden' });
  // Preis
  const s = ok('strom'); const pj = s ? preisJetzt(s.preis_verlauf, Date.now()) : null; const pi = I('preis');
  const pFl = fliese({ ziel: 'netz', ikonK: 'preis', titel: 'Strompreis', stufe: pi.stufe, wert: pj && !pj.alt ? zahl(pj.preis, 0) : '–', einheit: '€/MWh', unter: pj && !pj.alt ? `Börse, Stunde ab ${zeit(pj.t, false)}` : 'veraltet oder fehlt' });
  // Dunkelflaute
  const df = dunkelErgebnis(); const di = I('dunkel');
  const tage = df?.ok && !df.alt ? df.d.tage.slice(0, 4) : [];
  const dFl = fliese({ ziel: 'prognose', ikonK: 'dunkel', titel: 'Dunkelflaute', stufe: di.stufe,
    wert: tage.length ? (di.stufe === 'gruen' ? 'keine' : di.stufe === 'gelb' ? 'möglich' : 'lang') : '–',
    extra: tage.length ? `<div class="tagpunkte">${tage.map((t) => `<span class="${t.stufe}">${esc(t.tag.slice(0, 2))}</span>`).join('')}</div>` : '',
    unter: tage.length ? 'Wind + Sonne, nächste Tage' : esc(df?.grund || 'lädt …') });
  // Gas
  const rw = ok('reichweite')?.deutschland; const gi = gasIndikator();
  const gFl = fliese({ ziel: 'gas', ikonK: 'gas', titel: 'Gasspeicher', stufe: gi.stufe, wert: rw ? zahl(rw.fuellstand_prozent, 0) : '–', einheit: '%',
    extra: rw ? `<div class="fuell"><i style="--w:${Math.max(0, Math.min(100, rw.fuellstand_prozent))}%"></i></div>` : '', unter: rw ? 'Hintergrund, kein Stromwert' : esc(grund('reichweite')) });
  // Ausland (Summe der Flüsse)
  const c = ok('cbpf'); const sum = c?.laender?.find((l) => l.name === 'sum'); const cbT = c?.laender?.length ? c.laender[0].unix * 1000 : null; const cbAlt = cbT != null && istAlt(cbT, MAX_ALTER.fluesse);
  const aFl = fliese({ ziel: 'gas', ikonK: 'ausland', titel: 'Ausland', stufe: sum ? (cbAlt ? 'grau' : 'info') : 'grau', wert: sum ? zahl(Math.abs(sum.wert_gw), 1) : '–', einheit: 'GW',
    unter: sum ? `${sum.wert_gw >= 0 ? 'Import' : 'Export'} (Richtung unbestätigt)${cbAlt ? ' · veraltet' : ''}` : 'keine Flussdaten' });
  // Weltraumwetter, Unwetter
  const kp = ok('kp'); const ka = kp ? kpAuswertung(kp.reihe, kp.jetzt) : null; const ki = I('kp');
  const kFl = fliese({ ziel: 'gas', ikonK: 'kp', titel: 'Sonnensturm', stufe: ki.stufe, wert: ka ? zahl(ka.kp, 1) : '–', einheit: 'Kp', unter: ka ? (ka.kp < 5 ? 'ruhig' : ka.kp < 7 ? 'leichter Sturm' : 'starker Sturm') : 'keine Daten' });
  const dwd = ok('dwd'); const wa = dwd ? dwdAuswertung(warnungenFuer(dwd, ebene), dwd.zeit) : null; const wi = I('dwd');
  const wFl = fliese({ ziel: 'gas', ikonK: 'dwd', titel: 'Unwetter', stufe: wi.stufe, wert: wa ? String(wa.gelten.length) : '–', einheit: wa ? (wa.gelten.length === 1 ? 'Warnung' : 'Warnungen') : '', unter: wa ? (wa.angekuendigt.length ? `${wa.angekuendigt.length} angekündigt` : `DWD · ${esc(E.name)}`) : 'keine Daten' });
  // Vorsorge
  let st = {}; try { st = JSON.parse(localStorage.getItem('blackout.check') || '{}'); } catch { }
  const fertig = CHECKLISTE.filter((x) => st[x.id]).length; const anteil = fertig / CHECKLISTE.length;
  const vFl = fliese({ ziel: 'mehr', unterZiel: 'vorsorge', ikonK: 'vorsorge', titel: 'Vorsorge', stufe: anteil >= 1 ? 'gruen' : 'info', breit: true, wert: `${fertig}<small>/${CHECKLISTE.length}</small>`, extra: `<div class="fuell blau"><i style="--w:${Math.round(anteil * 100)}%"></i></div>`, unter: 'Checkliste BBK' });
  return `${held}<div class="fliesen">${fFl}${hFl}${pFl}${dFl}${gFl}${aFl}${kFl}${wFl}${vFl}</div>
  <details class="warum-box"${warumOffen ? ' open' : ''}><summary>Warum diese Ampel?</summary><ul class="warum">${[...ind].sort((a, b) => (!!a.nurInfo - !!b.nurInfo) || STUFEN[b.stufe].rang - STUFEN[a.stufe].rang).map((x) => `<li>${badge(x.stufe, x.badgeText)}<div><b>${esc(x.name)}</b><br><small>${esc(x.text)}</small></div></li>`).join('')}</ul>
  <p class="klein">Gesamtampel = höchste Stufe der aktuellen Anzeigen; graue zählen nicht, Gas höchstens Gelb. Auch Rot heißt nicht, dass ein Ausfall bevorsteht. <a href="#mehr" data-unter="schwellen">Schwellen ansehen</a></p></details>
  <p class="fuss">Anschläge sind nicht vorhersagbar – die Ampel zeigt nur Netz-, Markt- und Wetterlage.</p>`;
}

function seiteRegion() {
  const E = EBENEN[ebene]; const ereig = EREIGNISSE.filter(sichtbar);
  return kachel('Kurzfazit ' + esc(E.name), `<ul>${E.fazit.map((f) => `<li>${esc(f).replace(/\(unbestätigt\)/g, '<span class="m-unbest">(unbestätigt)</span>')}</li>`).join('')}</ul><div class="quelle">Aus ANALYSE.md (Stand 28.11.2026). Einordnungen sind eigene Einordnung, kein Behördenwert.</div>`)
    + kachel('Ereignisse ' + esc(E.name), ereig.length ? `<ul>${ereig.map((e) => `<li><b>${esc(e.titel)}</b> – ${esc(e.text)} <span class="beleg ${/unbest/.test(e.beleg) ? 'unbest' : 'norm'}">${esc(e.beleg)}</span></li>`).join('')}</ul>` : keineDaten('keine Ereignisse mit bekanntem Ort'))
    + `<a class="knopf haupt" href="#karte">Karte öffnen</a>`;
}

function frequenzBand(r, haW) {
  const pos = (f) => { const d = f - 50; if (Math.abs(d) <= 0.25) return 50 + d / 0.25 * 35; return d < 0 ? Math.max(0, 15 * (f - 47.5) / 2.25) : Math.min(100, 85 + 15 * (f - 50.25) / 2.25); };
  const marken = [[47.5, '47,5'], [49.0, '49,0'], [49.8, '49,8<br>−200'], [49.95, '−50'], [50, '50'], [50.05, '+50'], [50.2, '+200']];
  let s = '<div class="fband"><div class="skala"></div>';
  for (const [f, t] of marken) s += `<div class="m" style="left:${pos(f)}%"></div><div class="ml${Math.abs(f - 50.0) > 0.01 && Math.abs(f - 50) < 0.1 ? ' r2' : ''}" style="left:${pos(f)}%">${t}</div>`;
  if (r) s += `<div class="p ${r.alt ? 'alt' : ''}" style="left:${pos(r.hz)}%">Ref.<i></i></div>`;
  haW.filter((w) => w.hz != null).forEach((w, i) => { s += `<div class="p ha unten ${w.veraltet ? 'alt' : ''}" style="left:${pos(w.hz)}%;top:${88 + i * 17}px"><i></i>${esc(w.name)}</div>`; });
  return s + '</div><div class="legende"><span>Skala: Mitte ±250 mHz gedehnt, außen bis 47,5 Hz gestaucht</span><span>grün &lt; 100 · gelb 100–200 · rot &gt; 200 mHz (anhaltend)</span></div>';
}

function seiteNetz() {
  const r = freqRef(); const haW = haWerte(); const f = ok('freq');
  // Abgleich (Prüfung #9/#10): nur anhaltende Abweichungen, Referenz höchstens 15 min alt
  const abwHA = haW.filter((w) => w.hz != null && w.anhaltend);
  const spitzenHA = haW.filter((w) => w.spitze);
  const refZeitgleich = r && r.abgleichOk;
  const refZustand = !r ? 'fehlt' : !refZeitgleich ? `zu alt für Abgleich (Stand ${zeit(r.t, false)}, ${alter(r.t)})` : r.abw ? 'weicht ebenfalls ab' : 'unauffällig';
  let warn = '';
  if (abwHA.length >= 2 && refZeitgleich && r.abw) warn = `<div class="hinweis warn"><b>Warnsignal:</b> ${abwHA.length} eigene Standorte UND die Referenz weichen anhaltend ≥ 100 mHz ab.</div>`;
  else if (abwHA.length >= 1) warn = `<div class="hinweis">Eigene Messung weicht anhaltend ab (${abwHA.map((w) => esc(w.name)).join(', ')}). Referenz: ${esc(refZustand)}.${refZeitgleich && !r.abw && abwHA.length === 1 ? ' → wahrscheinlich Messfehler am Standort, kein Warnsignal.' : !refZeitgleich ? ' Kein Abgleich möglich – Referenz zu alt für Abgleich.' : ''}</div>`;
  if (spitzenHA.length) warn += `<div class="klein">Einzelne Spitze (nicht anhaltend, zählt nicht): ${spitzenHA.map((w) => esc(w.name)).join(', ')}.</div>`;
  const refAlterZeile = r ? `<div class="klein">Referenz-Alter: <b>${alter(r.t)}</b> (Stand ${zeit(r.t, false)}) · ${r.abgleichOk ? 'Abgleich mit eigenen Wechselrichtern möglich' : 'Referenz zu alt für Abgleich (&gt; 15 min)'}</div>` : '';
  const haKachel = `${ha.demo ? '<div class="demo-band">DEMO – Beispielwerte</div>' : ''}<div class="werte">${haW.map((w) => w.fehlt
    ? `<div class="wert veraltet"><div class="n">${esc(w.name)}</div><div class="v">–</div><small>${ha.status === 'ok' ? 'Sensor fehlt' : 'HA ' + esc(ha.text)}</small></div>`
    : `<div class="wert ${w.veraltet ? 'veraltet' : ''}"><div class="n">${esc(w.name)}</div><div class="v">${zahl(w.hz, w.stellen ?? 3)} <span class="einheit">Hz</span></div><small>${w.veraltet ? '⏸ veraltet · ' : ''}Δ ${zahl(Math.round((w.hz - 50) * 100) * 10 || 0, 0)} mHz · Meldung ${alter(w.lu)}${w.glaettenSek ? ` · Median über ${w.glaettenSek} s${w.sammelt ? ' (sammle Werte …)' : ''}` : ''}${w.spitze ? ' · Spitze' : ''}</small></div>`).join('')}</div>
    <div class="klein">Veraltet = seit ${VERALTET_MIN} min keine Meldung (last_updated). Eine Abweichung zählt nur anhaltend: EASun als Median über 60 s, Cloud-Sensoren ab 2 Messpunkten in Folge. ${esc(HA_FREQ[0].hinweis)}.</div>${ha.status !== 'ok' && !ha.demo ? `<p><a href="#mehr" data-unter="ha">Home Assistant verbinden</a> oder <a href="?demo">Demo ansehen</a></p>` : ''}`;

  // Verlauf heute
  const reihen = [];
  if (f?.minuten?.length) { reihen.push({ flaeche: f.minuten.map((m) => [m[0], m[2], m[3]]), klasse: 'flaeche1', name: 'Referenz Min/Max (1 s)' }); reihen.push({ punkte: f.minuten.map((m) => [m[0], m[1]]), klasse: 'reihe1', name: 'Referenz 1-min-Mittel' }); }
  if (haHist?.[HA_REF.mittel]?.length) reihen.push({ punkte: haHist[HA_REF.mittel].map((x) => [x[0] / 1000, x[1]]), klasse: 'reihe5', name: 'Referenz über HA (1-min-Mittel)' + (ha.demo ? ' (Demo)' : '') });
  if (haHist) HA_FREQ.forEach((h, i) => { let p = (haHist[h.id] || []); if (h.glaettenSek) p = glaetteVerlauf(p, h.glaettenSek * 1000, 60e3); if (p.length) reihen.push({ punkte: p.map((x) => [x[0] / 1000, x[1]]), klasse: 'reihe' + (i + 2), name: h.name + (h.glaettenSek ? ` (Median ${h.glaettenSek} s)` : '') + (ha.demo ? ' (Demo)' : '') }); });
  const alleY = reihen.flatMap((x) => x.punkte ? x.punkte.map((p) => p[1]) : x.flaeche.flatMap((p) => [p[1], p[2]])).filter((v) => v != null);
  const yMin = Math.min(49.85, ...alleY), yMax = Math.max(50.15, ...alleY);
  const jetzt = Date.now() / 1000;
  const verlauf = reihen.length ? linie(reihen, { yMin, yMax, xMin: jetzt - 24 * 3600, xMax: jetzt, hoehe: 240, titel: 'Frequenzverlauf (Referenz seit 00:00 UTC, HA 24 h)', yFormat: (v) => zahl(v, 2), band: [{ y0: 49.9, y1: 50.1, klasse: 'band-ok' }], linien: [{ y: 49.8, klasse: 'marke-rot', text: '49,8' }, { y: 50.2, klasse: 'marke-rot', text: '50,2' }, { y: 50, klasse: 'gitter' }] }) : keineDaten('Referenz: ' + grund('freq'));
  const tag = f?.tag;
  const tagKachel = tag ? `<div class="werte"><div class="wert"><div class="n">Minimum</div><div class="v">${zahl(tag.min, 3)}</div></div><div class="wert"><div class="n">Maximum</div><div class="v">${zahl(tag.max, 3)}</div></div><div class="wert"><div class="n">Mittel</div><div class="v">${zahl(tag.mittel, 3)}</div></div><div class="wert"><div class="n">größte Abweichung</div><div class="v">${zahl(tag.max_abw_mhz, 0)} <span class="einheit">mHz</span></div></div>
    <div class="wert"><div class="n">Sekunden &gt; 50 mHz</div><div class="v">${zahl(tag.sek_ueber_50mhz)}</div></div><div class="wert"><div class="n">&gt; 100 mHz</div><div class="v">${zahl(tag.sek_ueber_100mhz)}</div></div><div class="wert"><div class="n">&gt; 200 mHz</div><div class="v">${zahl(tag.sek_ueber_200mhz)}</div></div></div>${standText(f.stand, `${zahl(tag.werte)} Sekundenwerte, ${f.quelle}`)}` : keineDaten(grund('freq'));

  const ind = indikatoren().find((x) => x.key === 'freq');
  return `<h2>Netzfrequenz</h2>
  ${kachel('Referenz und eigene Messung', `${r ? `<div class="gross">${zahl(r.hz, 3)} <span class="einheit">Hz</span></div><div class="klein"><b>Stand ${zeit(r.t, false)}${r.live ? ', fast live (ca. 1–2 min Verzug)' : ', kein Live-Wert'}</b> · Δ ${zahl((r.hz - 50) * 1000, 0)} mHz · ${esc(r.quelle)}${r.alt ? ' · <b>veraltet</b>' : ''}</div>${r.maxMittel != null ? `<div class="klein">15 min vor Stand: größte Abweichung 1-min-Mittel ${zahl(r.maxMittel, 0)} mHz · größte 1-s-Spitze ${zahl(r.spitze, 0)} mHz${r.spitzeEinzeln ? ' (einzelne Spitze, zählt nicht für die Ampel)' : ''}</div>` : ''}${refAlterZeile}` : keineDaten('Referenz: ' + grund('freq') + ' / ' + grund('evFreq'))}
    ${frequenzBand(r && !r.alt ? r : null, haW)}${warn}
    <p class="klein">Die Referenz kommt bevorzugt über Home Assistant (jede Minute), sonst über den Daten-Roboter (stündlich). Warnsignal nur, wenn mehrere eigene Standorte UND die höchstens 15 min alte Referenz anhaltend abweichen. Rot/Gelb erst, wenn ≥ 2 Minuten-Mittel in Folge die Schwelle erreichen.</p>`, badge(ind.stufe, ind.badgeText))}
  ${kachel('Eigene Wechselrichter (Home Assistant)', haKachel, badge(ha.demo ? 'info' : ha.status === 'ok' ? 'gruen' : 'grau', ha.demo ? 'Demo' : ha.text))}
  ${kachel('Verlauf 24 h', verlauf + (haHistGrund ? `<div class="klein">HA-Verlauf: ${esc(haHistGrund)}</div>` : '') + (f ? standText(f.stand, 'Referenz ' + f.quelle) : ''))}
  ${kachel('Tageswerte Referenz (seit 00:00 UTC)', tagKachel)}
  ${kachel('Frequenz-Marken und Belegstand', `<table><tr><th>Marke</th><th>Bedeutung</th><th>Beleg</th></tr>
    <tr><td>50,000 Hz</td><td>Sollfrequenz Kontinentaleuropa</td><td>${belegMarke('norm')}</td></tr>
    <tr><td>±50 mHz</td><td>Standardfrequenzbereich (SO GL)</td><td>${belegMarke('unbest')}</td></tr>
    <tr><td>±200 mHz</td><td>Grenze dauerhafte Abweichung – Quellen nennen 180 mHz bzw. 49,5–50,5 Hz</td><td>${belegMarke('unbest')}</td></tr>
    <tr><td>49,8 Hz</td><td>Notfallmaßnahmen, Reserven, Pumpspeicher ab</td><td>${belegMarke('unbest')}</td></tr>
    <tr><td>49,0 Hz</td><td>Beginn Unterfrequenz-Lastabwurf (bis 48,1 Hz, ca. 40 % Last); Quelle NC ER VO (EU) 2017/2196 Anhang vorgemerkt</td><td>${belegMarke('unbest')}</td></tr>
    <tr><td>47,5 Hz</td><td>Erzeugung trennt sich vom Netz</td><td>${belegMarke('norm')}</td></tr></table><div class="quelle">Recherche r5, Frage 4. Vor Weitergabe ENTSO-E SO GL (VO (EU) 2017/1485) prüfen.</div>`)}
  <h2>Versorgung</h2>${sicher('Versorgung', seiteVersorgung)}`;
}

function seiteVersorgung() {
  const mix = ok('mix'), s = ok('strom'), sig = ok('signal');
  let werte, quelle, stand;
  if (mix?.werte) { const w = mix.werte; werte = { last: w.last, ws: (w.wind_onshore || 0) + (w.wind_offshore || 0) + (w.solar || 0), res: w.residuallast, gas: w.erdgas, gasAnteil: mix.gas_anteil_erzeugung_prozent, saldo: w.handelssaldo, ee: w.ee_anteil_last }; quelle = mix.quelle; stand = mix.zeit * 1000; }
  else if (s?.erzeugung_mw) { const e = s.erzeugung_mw; const sum = Object.values(e).reduce((a, b) => a + (b || 0), 0); const ws = (e['Wind onshore'] || 0) + (e['Wind offshore'] || 0) + (e.Photovoltaik || 0); werte = { last: s.verbrauch_mw, ws, res: s.verbrauch_mw - ws, gas: e.Erdgas, gasAnteil: e.Erdgas / sum * 100, saldo: null, ee: null }; quelle = s.quelle + ' (über Energieversorgung-App, Ersatz)'; stand = s.daten_stand_ms; }
  const mixK = werte ? `<div class="werte">
    <div class="wert"><div class="n">Last</div><div class="v">${gw(werte.last)}</div></div>
    <div class="wert"><div class="n">Wind + Sonne</div><div class="v">${gw(werte.ws)}</div></div>
    <div class="wert"><div class="n">Residuallast</div><div class="v">${gw(werte.res)}</div></div>
    <div class="wert"><div class="n">Erdgas-Strom</div><div class="v">${gw(werte.gas)}</div><small>${zahl(werte.gasAnteil, 1)} % der Erzeugung</small></div>
    ${werte.saldo != null ? `<div class="wert"><div class="n">Handelssaldo</div><div class="v">${gw(werte.saldo)}</div><small>${werte.saldo < 0 ? 'Export' : 'Import'} (Vorzeichen unbestätigt)</small></div>` : ''}
    ${werte.ee != null ? `<div class="wert"><div class="n">EE-Anteil an Last</div><div class="v">${zahl(werte.ee, 0)} %</div></div>` : ''}</div>${standText(stand, quelle)}` : keineDaten('Daten-Roboter: ' + grund('mix') + ' · Energieversorgung: ' + grund('strom'));
  const mixVerlauf = mix?.verlauf?.length ? linie([
    { punkte: mix.verlauf.map((v) => [v[0], v[1] / 1000]), klasse: 'reihe1', name: 'Last' },
    { punkte: mix.verlauf.map((v) => [v[0], v[2] / 1000]), klasse: 'reihe3', name: 'Residuallast' },
    { punkte: mix.verlauf.map((v) => [v[0], v[4] / 1000]), klasse: 'reihe4', name: 'Wind + Sonne' },
    { punkte: mix.verlauf.map((v) => [v[0], v[3] / 1000]), klasse: 'reihe2', name: 'Erdgas' }], { yMin: 0, titel: 'Strommix heute', yFormat: (v) => zahl(v, 0) + ' GW' }) : '';
  // Preis
  let preisK;
  if (s?.preis_verlauf?.length) {
    const pj = preisJetzt(s.preis_verlauf); const preis = pj?.preis ?? null;
    const st = !pj || pj.alt ? 'grau' : stufeAus(preis, 300, 600); const max = Math.max(...s.preis_verlauf.map((p) => p[1]));
    preisK = kachel('Börsenpreis Day-Ahead', `<div class="gross">${zahl(preis, 0)} <span class="einheit">€/MWh</span></div>${!pj || pj.alt ? `<div class="klein"><b>veraltet</b> – letzter Preispunkt ${pj ? zeit(pj.t) + ' (' + alter(pj.t) + ')' : 'fehlt'}</div>` : ''}<div class="klein">höchster Wert im Zeitraum: ${zahl(max, 0)} €/MWh · Referenz 12.12.2024: über 900 €/MWh (belegt)</div>
      ${linie([{ punkte: s.preis_verlauf, klasse: 'reihe1', name: 'Preis €/MWh' }], { yMin: Math.min(0, ...s.preis_verlauf.map((p) => p[1])), yMax: Math.max(650, max * 1.05), linien: [{ y: 300, klasse: 'marke', text: '300' }, { y: 600, klasse: 'marke-rot', text: '600' }], xFormat: (x) => new Date(x * 1000).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit' }), titel: 'Börsenpreis' })}
      <div class="klein">Hoher Preis = Knappheitssignal, kein Ausfall. ${belegMarke('eigen')} Schwellen 300/600 €/MWh.</div>${standText(s.stand, s.quelle)}`, badge(st, st === 'grau' ? 'veraltet' : undefined));
  } else preisK = kachel('Börsenpreis Day-Ahead', keineDaten(grund('strom')), badge('grau'));
  const sigK = sig?.jetzt ? kachel('Stromampel Energy-Charts', `<p>Erneuerbaren-Anteil jetzt: <b>${zahl(sig.jetzt.anteil, 0)} %</b> (Ampel der Quelle: ${esc({ 0: 'rot', 1: 'gelb', 2: 'grün', '-1': 'rot' }[sig.jetzt.signal] ?? sig.jetzt.signal)} = Ökostrom-Anteil)</p><div class="klein">${esc(sig.erklaerung)}. Zeigt Ökostrom-Anteil, nicht Versorgungssicherheit.</div>${standText(sig.stand, sig.quelle)}`) : kachel('Stromampel Energy-Charts', keineDaten(grund('signal')));
  return kachel('Strommix jetzt', mixK + mixVerlauf) + preisK + sigK;
}

function seitePrognose() {
  const df = dunkelErgebnis(); let dfK;
  if (df.ok) {
    const d = df.d;
    dfK = `${df.alt ? '<div class="hinweis warn"><b>Veraltet:</b> Die Wettervorhersage ist älter als 36 h (offline?).</div>' : ''}<div class="tage">${d.tage.map((t) => `<div class="tag"><b>${esc(t.tag)}</b>${badge(t.stufe)}<br>Ø etwa ${zahl(Math.round(t.anteil / 5) * 5, 0)} % der Last<br>Folge &lt;20 %: ~${t.maxLauf} h<br>${zahl(t.temp, 0)} °C</div>`).join('')}</div>
      ${linie([{ punkte: d.stunden.map((s) => [s.t / 1000, s.anteil]), klasse: 'reihe1', name: 'Wind + Sonne in % der Last (Schätzung)' }], { yMin: 0, linien: [{ y: 20, klasse: 'marke-rot', text: '20 %' }], xFormat: (x) => new Date(x * 1000).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit' }), titel: 'Dunkelflaute-Index', yFormat: (v) => zahl(v, 0) + ' %' })}
      ${linie([{ punkte: d.stunden.map((s) => [s.t / 1000, s.temp]), klasse: 'reihe2', name: 'Temperatur Ø 6 Orte (°C)' }], { hoehe: 140, xFormat: (x) => new Date(x * 1000).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit' }), titel: 'Temperatur', yFormat: (v) => zahl(v, 0) + '°' })}
      <p class="klein">Eigene grobe Schätzung ${belegMarke('eigen')}: Open-Meteo (Wind 100 m, Globalstrahlung) an ${ORTE_WETTER.length} Orten (${ORTE_WETTER.map((o) => esc(o.name)).join(', ')}), installierte Leistung: ${esc(df.instQuelle)}, Last: SMARD-Wochenprofil der letzten 10 Wochen, ${d.lastSkaliert ? `auf die aktuelle Ist-Last skaliert (Faktor ${zahl(d.lastFaktor, 2)})` : 'nicht skaliert (keine aktuelle Ist-Last)'}. ${d.kalibriert ? `Wind an der Ist-Einspeisung kalibriert (Faktor ${zahl(d.faktor, 2)}); Solar unkalibriert.` : 'Nicht kalibriert (keine aktuelle Ist-Einspeisung).'} Folge = ganze zusammenhängende Strecke unter 20 % (auch in den 8. Tag hinein). Gelb: &lt; 20 % über ≥ 24 h; rot: ≥ 48 h und Tagesmittel &lt; 0 °C.</p>`;
  } else dfK = keineDaten(df.grund);
  const pg = ok('prognose'); const pgK = pg?.verlauf?.length ? linie([
    { punkte: pg.verlauf.map((v) => [v[0], v[1] != null ? v[1] / 1000 : null]), klasse: 'reihe1', name: 'Wind an Land' },
    { punkte: pg.verlauf.map((v) => [v[0], v[2] != null ? v[2] / 1000 : null]), klasse: 'reihe3', name: 'Wind auf See' },
    { punkte: pg.verlauf.map((v) => [v[0], v[3] != null ? v[3] / 1000 : null]), klasse: 'reihe2', name: 'Solar' }], { yMin: 0, xFormat: (x) => new Date(x * 1000).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit' }), titel: 'Prognose Energy-Charts', yFormat: (v) => zahl(v, 0) + ' GW' }) + standText(pg.stand, pg.quelle) : keineDaten(grund('prognose'));
  // Risiko-Uhr
  const serie = ok(heatArt === 'residual' ? 'smardRes' : 'smardLast');
  let heatK;
  if (serie) {
    const m = wochenMatrix(serie); const zellen = m.flatMap((z, d) => z.map((v, h) => [d, h, v])).filter((x) => x[2] != null).sort((a, b) => b[2] - a[2]);
    const top = zellen.slice(0, 10).map((x) => [x[0], x[1]]); const tief = zellen.slice(-1)[0];
    const T = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const von = new Date(serie[0][0]).toLocaleDateString('de-DE'), bis = new Date(serie[serie.length - 1][0]).toLocaleDateString('de-DE');
    heatK = `${heatmap(m, { titel: 'Risiko-Uhr', markiere: top })}<p class="klein">Umrandet: die 10 Stunden mit den höchsten Mittelwerten (${top.slice(0, 3).map(([d, h]) => `${T[d]} ${h} Uhr`).join(', ')} …). Niedrigster Wert: ${T[tief[0]]} ${tief[1]} Uhr. Werte in GW, Mittel ${esc(von)}–${esc(bis)}.</p>`;
  } else heatK = keineDaten('SMARD: ' + grund(heatArt === 'residual' ? 'smardRes' : 'smardLast'));
  return `<h2>Prognose</h2>
  ${kachel('Dunkelflaute 7 Tage', dfK, df.ok ? '' : badge('grau'))}
  ${kachel('Wind/Solar-Prognose (Energy-Charts, ca. 1–2 Tage)', pgK)}
  ${kachel('Risiko-Uhr (Wochentag × Stunde)', `<div class="umschalter" role="group" aria-label="Wert der Risiko-Uhr"><button data-heat="residual" aria-pressed="${heatArt === 'residual'}" class="${heatArt === 'residual' ? 'an' : ''}">Residuallast</button><button data-heat="last" aria-pressed="${heatArt === 'last'}" class="${heatArt === 'last' ? 'an' : ''}">Netzlast</button></div>${heatK}
    <p class="klein"><b>Lesart:</b> Residuallast = Last minus Wind und Sonne, also was Kraftwerke, Speicher und Importe decken müssen. Im Winter sind die Abende (ca. 17–19 Uhr) knapp – die teuerste Stunde am 12.12.2024 war 17–18 Uhr (belegt); das allgemeine Muster „Winterabend“ ist unbestätigt. Wochenend-Mittage mit viel Sonne und wenig Last sind eher ein Überschuss- und Spannungsthema (Iberien 28.04.2025 mittags: Auslöser Überspannung, nicht zu viel PV – belegt).</p>
    <div class="quelle">Quelle: Bundesnetzagentur | SMARD.de (CC BY 4.0), Filter ${SMARD.residual} Residuallast / ${SMARD.last} Netzlast, Stundenwerte.</div>`)}`;
}

function seiteGas() {
  const g = ok('gas'), rw = ok('reichweite'), mix = ok('mix');
  const gi = gasIndikator();
  let gasK;
  if (g?.deutschland) {
    const de = g.deutschland; const z = rw?.deutschland;
    const verl = (de.verlauf || []).map(([d, v]) => [Date.parse(d) / 1000, v]); const proj = (z?.projektion || []).map(([d, v]) => [Date.parse(d) / 1000, v]);
    gasK = `<div class="gross">${zahl(de.fuellstand_prozent, 1)} <span class="einheit">%</span></div><div class="klein">Gastag ${esc(de.gastag)} · ${zahl(de.gas_twh, 1)} von ${zahl(de.kapazitaet_twh, 1)} TWh · Ausspeicherung ${zahl(de.ausspeicherung_gwh, 0)} GWh/Tag</div>
      ${gi.kurz ? `<p><b>Gas-Ampel:</b> ${badge(gi.stufe, gi.badgeText)} ${esc(gi.kurz)}</p>` : ''}
      ${linie([{ punkte: verl, klasse: 'reihe1', name: 'Füllstand' }, { punkte: proj, klasse: 'reihe2', name: 'Projektion bei gleichbleibender Ausspeicherung (Energieversorgung-App)' }], { yMin: 0, yMax: 100, linien: [{ y: 70, klasse: 'marke', text: '70 % (Gesamtwert 1.11., rechnerisch)' }, { y: 30, klasse: 'marke-rot', text: '30 % (1.2., unbestätigt)' }], xFormat: (x) => new Date(x * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }), yFormat: (v) => zahl(v, 0) + ' %', titel: 'Gasspeicher' })}
      ${z ? `<div class="werte"><div class="wert"><div class="n">Reichweite bei gleichbleibender Ausspeicherung</div><div class="v">${esc(rundTage(z.tage_aktuell))}</div><small>grob geschätzt</small></div><div class="wert"><div class="n">… mit Wettervorhersage</div><div class="v">${esc(rundTage(z.tage_wetter))}</div><small>grob geschätzt</small></div><div class="wert"><div class="n">30 %-Marke erreicht etwa</div><div class="v">${esc(ungefaehr(z.ziel?.marke_ca_datum))}</div><small>grob geschätzt</small></div></div>
        <p class="klein">Reichweite = Speicherinhalt ÷ mittlere Netto-Ausspeicherung der letzten 7 Tage, also <b>bei gleichbleibender Ausspeicherung</b> wie zuletzt – Importe, LNG und Inlandsförderung laufen dabei wie bisher weiter. Keine Prognose eines Mangels. (Die Quelle beschreibt dies als „ohne Importe“; das trifft nicht zu.)</p>` : keineDaten('Reichweite: ' + grund('reichweite'))}
      <p class="klein">Vorgabe zum 1.11.: 80 % je Speicheranlage (45 % bei sechs Anlagen), daraus Gesamtwert rechnerisch ca. 70 % ${belegMarke('norm')} – verfehlt (ca. 61 % am 1.11.2026, belegt). 30 % zum 1.2. ${belegMarke('unbest')} (1 Quelle); die Gelb-Schwelle ist eine eigene Schwelle, angelehnt daran. Vorgaben laufen nach Presseberichten Ende 2026 aus (unbestätigt). Gas treibt die Strom-Gesamtampel höchstens bis Gelb.</p>${standText(g.stand, g.quelle)}`;
  } else gasK = keineDaten(grund('gas'));
  const bbListe = (rw?.brandenburg || []).length && ebene !== 'de' ? kachel('Speicher in Brandenburg', `<table><tr><th>Speicher</th><th class="zahl">Füllstand</th><th class="zahl">Reichweite (gleichbl. Ausspeicherung)</th></tr>${rw.brandenburg.map((b) => `<tr><td>${esc(b.name)}</td><td class="zahl">${zahl(b.fuellstand_prozent, 1)} %</td><td class="zahl">${b.tage_aktuell != null ? zahl(b.tage_aktuell, 0) + ' Tage' : '–'}</td></tr>`).join('')}</table>${standText(rw.stand, 'Energieversorgung-App (GIE AGSI+)')}`) : '';
  const kopplung = kachel('Gas ↔ Strom: der Zusammenhang', `<p>Erdgas-Kraftwerke decken gerade <b>${mix?.gas_anteil_erzeugung_prozent != null ? zahl(mix.gas_anteil_erzeugung_prozent, 1) + ' %' : '–'}</b> der Stromerzeugung (${mix ? gw(mix.werte.erdgas) : '–'}). Sie springen vor allem ein, wenn Wind und Sonne fehlen (Dunkelflaute, Winterabend) <span class="m-eigen">(eigene Einordnung)</span>.</p>
    <p><b>Ein niedriger Gasspeicher heißt nicht automatisch Stromausfall.</b> Gaskraftwerke sind nur ein Teil der Reserve; im Gas-Notfall werden zuerst Industriekunden eingeschränkt, Haushalte und Wärmeversorgung sind geschützt (belegt). Systemrelevante Gaskraftwerke (§ 13f EnWG) sollen weiter versorgt werden <span class="m-unbest">(unbestätigt)</span>.</p>
    <ul><li>Gaskraftwerke speisten 2025 rund 20 % mehr ein als 2024 (Richtung belegt; Prozentanteil 2025 unbestätigt).</li><li>Notfallplan Gas: drei Stufen (belegt). Aktuell Frühwarnstufe seit 1.7.2025 (unbestätigt).</li><li>Ein direkter Mechanismus „Gasmangel → Stromausfall“ ist <span class="m-unbest">unbestätigt</span>. Geschützte Kunden im Gas-Notfall sind u. a. Haushalte und Wärmeversorgung.</li></ul>`);
  // Ausland
  const c = ok('cbpf'), fx = ok('faktoren');
  const NAMEN = { Austria: 'Österreich', Belgium: 'Belgien', 'Czech Republic': 'Tschechien', Denmark: 'Dänemark', France: 'Frankreich', Luxembourg: 'Luxemburg', Netherlands: 'Niederlande', Norway: 'Norwegen', Poland: 'Polen', Sweden: 'Schweden', Switzerland: 'Schweiz', sum: 'Summe' };
  const cbT = c?.laender?.length ? c.laender[0].unix * 1000 : null; const cbAlt = cbT != null && istAlt(cbT, MAX_ALTER.fluesse);
  const cbK = c?.laender?.length ? `${cbAlt ? `<div class="hinweis warn"><b>Veraltet:</b> Zeitpunkt ${zeit(cbT)} (${alter(cbT)}) – Energy-Charts liefert Flüsse mit Verzug.</div>` : ''}${balken(c.laender.map((l) => ({ name: NAMEN[l.name] || l.name, wert: l.wert_gw, text: `${zahl(l.wert_gw, 2)} GW (Ø ${zahl(l.mittel_gw, 1)})` })), { einheit: 'GW', st: 2 })}<p class="klein">rechts = nach DE (Import, unbestätigt) · links = aus DE (Export). Ø = Mittel des abgefragten Zeitraums.</p><p class="klein">Zeitpunkt <b>${zeit(cbT)} (${alter(cbT)})</b>. ${esc(c.hinweis)}</p>${standText(c.stand, c.quelle)}` : keineDaten(grund('cbpf'));
  const nbK = fx?.nachbarn_wetter?.length ? `<table><tr><th>Land</th><th class="zahl">Ø letzte 7 Tage</th><th class="zahl">Ø nächste 7 Tage</th></tr>${fx.nachbarn_wetter.map((n) => `<tr><td>${esc(n.land)}</td><td class="zahl">${zahl(n.temp_letzte_7, 1)} °C</td><td class="zahl">${zahl(n.temp_naechste_7, 1)} °C</td></tr>`).join('')}</table>${standText(fx.stand, 'Energieversorgung-App (Open-Meteo)')}` : keineDaten(grund('faktoren'));
  // Weitere Faktoren
  const ALLE = indikatoren(); const kp = ok('kp'); const kpInd = ALLE.find((x) => x.key === 'kp'); const ka = kp ? kpAuswertung(kp.reihe, kp.jetzt) : null;
  const kpK = kp && ka ? `<div class="gross">Kp ${zahl(ka.kp, 1)} <span class="einheit">(3 h)</span></div><div class="klein">Intervall ab ${zeit(ka.t)} (${alter(ka.t)})${ka.alt ? ' · <b>veraltet</b>' : ''}${ka.schaetzung != null ? ` · Schätzung jetzt (1 min): Kp ${zahl(ka.schaetzung, 1)}, zählt nicht für die Ampel` : ''}</div>${linie([{ punkte: kp.reihe.map((x) => [x.t / 1000, x.kp]), klasse: 'reihe3', name: 'Kp (3 h)' }], { yMin: 0, yMax: 9, linien: [{ y: 7, klasse: 'marke', text: 'G3' }, { y: 8, klasse: 'marke-rot', text: 'G4' }], hoehe: 150, xFormat: (x) => new Date(x * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }), titel: 'Kp-Index', yFormat: (v) => zahl(v, 0) })}<div class="klein">NOAA SWPC (Public Domain). ${belegMarke('norm')} G3 = Kp 7, G4 = Kp 8. Ein Supersturm gilt als sehr selten; Vorwarnzeit ca. 20 h (unbestätigt).</div>` : keineDaten(grund('kp'));
  const dwd = ok('dwd'); let dwdK;
  if (dwd) {
    const a = dwdAuswertung(warnungenFuer(dwd, ebene), dwd.zeit);
    const tabelle = (liste, spalte) => { const w = [...liste].sort((x, y) => y.stufe - x.stufe); const eindeutig = []; const ges = new Set(); for (const x of w) { const k = x.event + x.stufe + (ebene === 'de' ? '' : x.regionName); if (!ges.has(k)) { ges.add(k); eindeutig.push(x); } }
      return `<table><tr><th>Stufe</th><th>Ereignis</th><th>Gebiet</th><th>${spalte}</th></tr>${eindeutig.slice(0, 15).map((x) => `<tr><td>${esc(x.stufe)}</td><td>${esc(x.event)}</td><td>${esc(ebene === 'de' ? x.state : x.regionName)}</td><td>${spalte === 'ab' ? zeit(x.start) : zeit(x.end)}</td></tr>`).join('')}</table>${eindeutig.length > 15 ? `<p class="klein">… und ${eindeutig.length - 15} weitere</p>` : ''}`; };
    dwdK = (a.alt ? `<div class="hinweis warn"><b>Veraltet:</b> Warnliste vom ${zeit(dwd.zeit)} (${alter(dwd.zeit)}).</div>` : '') + (a.gelten.length ? `<p><b>Gültig jetzt</b></p>${tabelle(a.gelten, 'bis')}` : `<p>Keine gültige Warnung für ${esc(EBENEN[ebene].name)}.</p>`) + (a.angekuendigt.length ? `<p><b>Angekündigt</b> (zählt erst, wenn sie gilt)</p>${tabelle(a.angekuendigt, 'ab')}` : '');
    dwdK += `<div class="klein">Stufe = DWD-Warnstufe (aus Feld „level“ − 1 abgeleitet, unbestätigt). NINA-Warnungen: später (brauchen Proxy).</div>${standText(dwd.zeit, 'Deutscher Wetterdienst (GeoNutzV)')}`;
  } else dwdK = keineDaten(grund('dwd'));
  const wet = ok('wetter'); const wetK = wet ? (() => { const reihe = ebene === 'de' ? wet.deutschland : wet.brandenburg; const i = wet.heute_index; return `<p>Tagesmittel heute ${ebene === 'de' ? 'Deutschland' : 'Brandenburg (Potsdam)'}: <b>${zahl(reihe?.[i], 1)} °C</b>, nächste 7 Tage Ø ${zahl(mittel((reihe || []).slice(i + 1, i + 8)), 1)} °C</p>${standText(wet.stand, wet.quelle)}`; })() : keineDaten(grund('wetter'));
  const rhein = fx?.rhein ? `<p>Rheinpegel Kaub: <b>${zahl(fx.rhein.pegel_cm, 0)} cm</b> (${esc(fx.rhein.zustand)}) – wichtig für Kohle- und Öltransporte.</p>${standText(fx.rhein.zeit, fx.rhein.quelle)}` : '';
  return `<h2>Gas ↔ Strom</h2>${kachel('Gasspeicher Deutschland', gasK, badge(gi.stufe, gi.badgeText))}${bbListe}${kopplung}
  <h2>Ausland</h2>${kachel('Physikalische Flüsse je Nachbarland', cbK, cbT != null ? badge(cbAlt ? 'grau' : 'info', cbAlt ? 'veraltet' : alter(cbT)) : '')}${kachel('Temperaturen Nachbarländer', nbK)}
  ${kachel('Großstörungen in Europa', `<ul><li><b>Iberien 28.04.2025</b>: Totalausfall Spanien/Portugal, fast vollständig innerhalb eines Tages behoben; Ursache v. a. Überspannung (belegt).</li><li><b>08.01.2021</b>: Netzauftrennung Kontinentaleuropa, nach ca. 1 h wieder verbunden (belegt).</li><li><b>04.11.2006</b>: UCTE-Störung, Auslöser in Deutschland (Emsland) (belegt).</li></ul><p class="klein">Deutschland hängt am Verbundnetz; Störungen können sich ausbreiten (eigene Einordnung).</p>`)}
  <h2>Weitere Faktoren</h2>${kachel('Weltraumwetter', kpK, badge(kpInd.stufe, kpInd.badgeText))}${kachel('DWD-Warnungen ' + esc(EBENEN[ebene].name), dwdK, (() => { const x = ALLE.find((y) => y.key === 'dwd'); return badge(x.stufe, x.badgeText); })())}${kachel('Temperatur', wetK + rhein)}`;
}

/* ---------------- Karte ---------------- */
const RANG = { ohv: 0, bb: 1, de: 2 };
const sichtbar = (e) => RANG[e.ebene] <= RANG[ebene];
let karte = null, kartenEbene = null, markerGruppe = null;
function karteZeichnen() {
  const box = $('#karte'); const liste = $('#karte-liste');
  const ereig = EREIGNISSE.filter(sichtbar);
  liste.innerHTML = kachel('Punkte auf der Karte', `<ul>${ereig.map((e) => `<li>${ART_SYMBOL[e.art] || '•'} <b>${esc(e.ort)}</b>: ${esc(e.titel)} <span class="beleg ${/unbest/.test(e.beleg) ? 'unbest' : 'norm'}">${esc(e.beleg)}</span></li>`).join('')}</ul><p class="klein">Nur Ereignisse mit bekanntem Ort aus ANALYSE.md. Punkte = Ortsmitte bzw. ungefähr, nicht der genaue Standort. Leuchtturm-Standorte in Oberhavel sind nicht veröffentlicht. Karte © OpenStreetMap-Mitwirkende.</p>`);
  if (typeof L === 'undefined') { box.innerHTML = keineDaten('Kartenbibliothek nicht geladen'); return; }
  if (!karte) {
    karte = L.map(box, { zoomControl: true });
    const kacheln = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(karte);
    let gemeldet = false; kacheln.on('tileerror', () => { if (!gemeldet) { gemeldet = true; log('warn', 'Kartenkacheln nicht ladbar (offline?)'); } });
    markerGruppe = L.layerGroup().addTo(karte);
  }
  if (kartenEbene !== ebene) {
    markerGruppe.clearLayers();
    L.circle([52.754, 13.237], { radius: 1500, color: '#2c5d8a', weight: 1, fillOpacity: .08 }).bindPopup('Oranienburg (Kreisstadt Oberhavel)').addTo(markerGruppe);
    for (const e of ereig) L.marker([e.lat, e.lon], { icon: L.divIcon({ className: 'ev-marker', html: ART_SYMBOL[e.art] || '•', iconSize: [32, 32] }), title: e.titel }).bindPopup(`<b>${esc(e.titel)}</b><br>${esc(e.text)}<br><small>Beleg: ${esc(e.beleg)}</small>`).addTo(markerGruppe);
    karte.setView(EBENEN[ebene].zentrum, EBENEN[ebene].zoom); kartenEbene = ebene;
  }
  setTimeout(() => karte.invalidateSize(), 50);
}

/* ---------------- Mehr ---------------- */
let unter = 'vorsorge';
function seiteMehr() {
  const knoepfe = [['vorsorge', 'Vorsorge'], ['region', 'Region & Karte'], ['schwellen', 'Schwellen'], ['analyse', 'Analyse & Quellen'], ['quellen', 'Datenquellen'], ['ha', 'Home Assistant'], ['logbuch', 'Logbuch']];
  let inhalt = '';
  if (unter === 'vorsorge') {
    let st = {}; try { st = JSON.parse(localStorage.getItem('blackout.check') || '{}'); } catch { }
    const p = Math.max(1, Math.min(20, parseInt(st._personen || 2, 10)));
    const fertig = CHECKLISTE.filter((c) => st[c.id]).length;
    inhalt = kachel('Vorsorge-Checkliste (BBK)', `<p>BBK-Ratgeber (13.10.2025): Selbstversorgung möglichst für 10 Tage, mindestens 3 Tage als Einstieg (belegt). Gespeichert nur auf diesem Gerät.</p>
      <label for="personen">Personen im Haushalt</label><input type="number" min="1" max="20" id="personen" value="${p}" inputmode="numeric">
      <p><b>${fertig} von ${CHECKLISTE.length}</b> erledigt</p>
      ${CHECKLISTE.map((c) => `<label class="check ${st[c.id] ? 'fertig' : ''}"><input type="checkbox" data-check="${c.id}" ${st[c.id] ? 'checked' : ''}><span><span class="ct">${esc(c.text)}</span> <span class="beleg ${c.beleg === 'belegt' ? 'norm' : 'unbest'}">${esc(c.beleg)}</span>${c.menge ? `<br><small>${esc(c.menge(p))}</small>` : ''}${c.hinweis ? `<br><small>${esc(c.hinweis)}</small>` : ''}</span></label>`).join('')}
      <p class="klein">Bei langem, großflächigem Ausfall: Anlaufstellen („Leuchttürme“) aufsuchen. Standorte in Oberhavel noch nicht veröffentlicht.</p>`);
  } else if (unter === 'region') {
    inhalt = seiteRegion();
  } else if (unter === 'schwellen') {
    inhalt = `<div class="hinweis">Die App zeigt keine Wahrscheinlichkeiten. Jede Ampel beruht auf einer offenen Schwelle. Belegstand: ${belegMarke('norm')} ${belegMarke('eigen')} ${belegMarke('unbest')}</div>` + SCHWELLEN.map((s) => kachel(esc(s.titel), `<p><b>${esc(s.stufen)}</b></p><p class="klein">${esc(s.text)}</p>`, belegMarke(s.beleg))).join('') + kachel('Gesamtampel', '<p>Höchste Stufe der aktuellen Einzelanzeigen (Frequenz, Preis, Dunkelflaute, Gas, Weltraumwetter, DWD). Anzeigen ohne Daten oder mit veralteten Daten (grau) zählen nicht. Haben weniger als die Hälfte aktuelle Daten, zeigt die Gesamtampel „unvollständig“. Gas zählt höchstens als Gelb (kein direkter Stromwert). Künftige DWD-Warnungen zählen erst, wenn sie gelten. Höchstalter: Frequenz-Referenz 90 min (Abgleich 15 min), Preis 2 h, DWD 1 h, Kp 6 h, Gas 3 Tage, Wettervorhersage 36 h, Flüsse 3 h (nur Anzeige). Auch Rot heißt nicht, dass ein Ausfall bevorsteht. Anschläge sind nicht vorhersagbar.</p>', belegMarke('eigen'));
  } else if (unter === 'analyse') {
    inhalt = `<div class="kachel md" id="analyse">${analyseHtml || '<p>lädt …</p>'}</div>`;
    if (!analyseHtml) holeJSON('content/ANALYSE.md', { name: 'ANALYSE.md', text: true }).then((t) => { analyseHtml = markdown(t); planeZeichnen(); }).catch((e) => { analyseHtml = keineDaten('ANALYSE.md: ' + e.message); planeZeichnen(); });
  } else if (unter === 'quellen') {
    const zeilen = Object.keys(QUELLEN).map((k) => `<tr><td>${esc(k)}</td><td>${D[k] ? (D[k].ok ? badge('gruen', 'ok') : badge('rot', 'Fehler')) : badge('grau', 'lädt')}</td><td><small>${esc(D[k]?.ok ? (D[k].d?.stand ? 'Stand ' + zeit(Date.parse(D[k].d.stand)) : '') : (D[k]?.grund || ''))}</small></td></tr>`).join('');
    const rf = ok('robFehler'); const rm = ok('robMeta');
    inhalt = kachel('Status der Datenquellen', `<div class="tabelle"><table><tr><th>Quelle</th><th>Status</th><th>Stand / Grund</th></tr>${zeilen}</table></div>`) +
      kachel('Daten-Roboter (scripts/fetch.py)', rm ? `<p>Letzter Lauf: ${zeit(Date.parse(rm.stand))} (${alter(Date.parse(rm.stand))})</p>${rf?.fehler?.length ? `<ul>${rf.fehler.map((f) => `<li>${esc(f.quelle)}: ${esc(f.fehler)}</li>`).join('')}</ul>` : '<p>Keine Fehler beim letzten Lauf.</p>'}` : keineDaten(grund('robMeta'))) +
      kachel('Datenwege', `<ul><li><b>Direkt im Browser:</b> Energieversorgung-App (stündlich), SMARD (BNetzA, CC BY 4.0), Open-Meteo (CC BY 4.0), NOAA SWPC, DWD.</li><li><b>Daten-Roboter:</b> Energy-Charts (Fraunhofer ISE, CC BY 4.0) – Frequenz, Strommix, Flüsse, Stromampel, Prognose, installierte Leistung. Grund: Energy-Charts erlaubt keinen Browser-Abruf von fremden Seiten (CORS).</li><li><b>Home Assistant:</b> nur lesend, vier Frequenz-Sensoren.</li></ul>`);
  } else if (unter === 'ha') {
    inhalt = `<div class="kachel"><h3>Home Assistant ${badge(ha.demo ? 'info' : ha.status === 'ok' ? 'gruen' : 'grau', ha.demo ? 'Demo' : ha.text)}</h3><div id="ha-form"></div></div>`;
  } else if (unter === 'logbuch') {
    const e = logEintraege();
    inhalt = kachel('Änderungen', AENDERUNGEN.map((a) => `<p><b>v${esc(a.v)}</b> · ${esc(a.datum)}<br>${esc(a.text)}</p>`).join('')) +
      kachel('Laufzeit-Log (Datenabrufe, Fehler)', `<div class="reihe"><button class="knopf" id="log-leeren">Leeren</button><button class="knopf" id="log-kopieren">Kopieren</button></div><div class="log">${e.map((x) => `<div class="${esc(x.art)}"><time>${zeit(x.t)}</time>${esc(x.art)}: ${esc(x.text)}</div>`).join('') || '<p>leer</p>'}</div>`);
  }
  return `<h2>Mehr</h2><div class="unter-nav">${knoepfe.map(([k, t]) => `<button class="knopf ${unter === k ? 'haupt' : ''}" data-unter="${k}">${t}</button>`).join('')}</div>${inhalt}<p class="klein" style="text-align:center;margin-top:20px">Blackout-Kieker v${VERSION} · Datenstand siehe je Kachel</p>`;
}
let analyseHtml = '';

/* ---------------- Zeichnen ---------------- */
let zuletztSeite = '';
const SEITEN = { lage: seiteLage, netz: seiteNetz, prognose: seitePrognose, gas: seiteGas, mehr: seiteMehr };
function zeichnen() {
  document.querySelectorAll('.ebenen button').forEach((b) => { b.classList.toggle('an', b.dataset.ebene === ebene); b.setAttribute('aria-pressed', String(b.dataset.ebene === ebene)); });
  document.querySelectorAll('.leiste a').forEach((a) => { a.classList.toggle('an', a.dataset.s === seite); if (a.dataset.s === seite) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.querySelectorAll('.seite').forEach((s) => { s.hidden = s.id !== 's-' + seite; });
  const hs = $('#ha-status'); hs.className = 'ha-status ' + ha.status; hs.querySelector('span').textContent = ha.demo ? 'Demo' : 'HA'; hs.title = 'Home Assistant: ' + ha.text;
  $('#demo-band').hidden = !ha.demo;
  const fr = freqRef(); document.body.dataset.netz = fr && !fr.alt ? fr.stufe : 'grau'; // nur Optik: Kopfwelle
  document.body.dataset.seite = seite;
  const istNeu = seite !== zuletztSeite; zuletztSeite = seite;
  if (seite === 'karte') return karteZeichnen();
  const el = $('#s-' + seite);
  el.classList.toggle('neu', istNeu); // Einblend-Animation nur beim Seitenwechsel
  // Eingaben nicht beim Tippen zerstören
  if (el.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const y = scrollY;
  el.innerHTML = (seite !== 'lage' ? '<a class="zurueck" href="#lage">‹ Übersicht</a>' : '') + sicher(seite, SEITEN[seite]);
  if (seite === 'mehr' && unter === 'ha') formular($('#ha-form'), planeZeichnen);
  scrollTo(0, y);
}

/* ---------------- Bedienung ---------------- */
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-ebene],[data-unter],[data-heat],#neu,#log-leeren,#log-kopieren,#ha-status'); if (!t) return;
  if (t.dataset.ebene) { ebene = t.dataset.ebene; try { localStorage.setItem('blackout.ebene', ebene); } catch { } log('bedienung', 'Ebene ' + EBENEN[ebene].name); zeichnen(); }
  else if (t.dataset.unter) { unter = t.dataset.unter; if (seite !== 'mehr') location.hash = 'mehr'; else zeichnen(); }
  else if (t.dataset.heat) { heatArt = t.dataset.heat; zeichnen(); }
  else if (t.id === 'neu') { log('bedienung', 'Neu laden'); laden(); haVerlaufLaden(true); }
  else if (t.id === 'log-leeren') { logLeeren(); zeichnen(); }
  else if (t.id === 'log-kopieren') { navigator.clipboard?.writeText(logEintraege().map((x) => `${new Date(x.t).toISOString()} ${x.art}: ${x.text}`).join('\n')).then(() => log('info', 'Logbuch kopiert')).catch(() => { }); }
  else if (t.id === 'ha-status') { unter = 'ha'; location.hash = 'mehr'; }
});
document.addEventListener('change', (ev) => {
  const t = ev.target; let st = {}; try { st = JSON.parse(localStorage.getItem('blackout.check') || '{}'); } catch { }
  if (t.dataset.check) { st[t.dataset.check] = t.checked; }
  else if (t.id === 'personen') { st._personen = parseInt(t.value, 10) || 1; }
  else return;
  try { localStorage.setItem('blackout.check', JSON.stringify(st)); } catch { }
  t.blur(); zeichnen();
});
function route() { const h = location.hash.replace('#', ''); seite = SEITEN[h] || h === 'karte' ? h : 'lage'; mitUebergang(zeichnen); if (seite === 'netz') haVerlaufLaden(); }
addEventListener('hashchange', route);
/* Seitenwechsel mit View Transition, wenn verfügbar und Bewegung erwünscht (nur Optik) */
function mitUebergang(f) {
  if (document.startViewTransition && zuletztSeite && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(f); else f();
}
aufLog(() => { if (seite === 'mehr' && unter === 'logbuch') planeZeichnen(); });

/* HA-Verlauf (24 h) – nur auf der Netz-Seite, höchstens alle 10 min */
async function haVerlaufLaden(erzwingen) {
  if (!(ha.status === 'ok' || ha.demo)) { haHistGrund = ha.demo ? '' : 'Home Assistant nicht verbunden'; return; }
  if (!erzwingen && Date.now() - haHistZeit < 10 * 60e3) return;
  haHistZeit = Date.now();
  try { haHist = await historie(24); haHistGrund = ''; log('abruf', 'HA-Verlauf 24 h: ok'); } catch (e) { haHistGrund = e.message; log('fehler', 'HA-Verlauf: ' + e.message); }
  planeZeichnen();
}

/* ---------------- Start ---------------- */
haStart((art) => { if (art === 'verbunden') haVerlaufLaden(true); if (art === 'status' || seite === 'netz' || seite === 'lage') planeZeichnen(); });
if (ha.demo) haVerlaufLaden(true);
route();
laden();
setInterval(() => { if (!document.hidden) laden(); }, 10 * 60e3);
addEventListener('error', (e) => log('fehler', 'Skriptfehler: ' + (e.message || e)));
addEventListener('unhandledrejection', (e) => log('fehler', 'Unbehandelt: ' + (e.reason?.message || e.reason)));

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hatteSteuerung = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(() => log('info', 'Offline-Speicher aktiv')).catch((e) => log('warn', 'Service Worker: ' + e.message));
  // Nach einem Update laufen sonst alte und neue Dateien gemischt (Prüfung #30)
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hatteSteuerung) { const h = $('#neu-version'); if (h) h.hidden = false; log('info', 'Neue Version aktiv – neu laden empfohlen'); } });
}
/* CSP-Verstöße ins Logbuch (Prüfung #20) */
addEventListener('securitypolicyviolation', (e) => log('warn', `CSP blockiert: ${e.violatedDirective} ${e.blockedURI || ''}`));
