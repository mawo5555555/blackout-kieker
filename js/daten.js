/* Blackout-Kieker · Datenquellen und Auswertung. Jede Funktion wirft bei Fehlern (Grund im Text),
 * die Oberfläche fängt das ab und zeigt „keine Daten“ + Grund. */
import { URL, SMARD, ORTE_WETTER } from './config.js';
import { holeJSON, cacheHole, cacheSetze, mittel, log } from './util.js';

/* Energieversorgung-App (CORS offen, stündlich) */
export const ev = (name) => holeJSON(URL.ev + name + '.json', { name: 'Energieversorgung/' + name });
/* Eigener Daten-Roboter (scripts/fetch.py → data/) */
export const lokal = (name) => holeJSON('data/' + name + '.json', { name: 'Daten-Roboter/' + name });

/* SMARD: Stundenwerte der letzten n Wochen für einen Filter → [[ms, wert], …] */
export async function smardStunden(filter, wochen = 10) {
  const key = `smard.${filter}.${wochen}`; const c = cacheHole(key, 6 * 3600e3); if (c) return c;
  const idx = await holeJSON(`${URL.smard}${filter}/DE/index_hour.json`, { name: `SMARD ${filter} Index` });
  const ts = (idx.timestamps || []).slice(-wochen);
  if (!ts.length) throw new Error('SMARD: keine Zeitstempel');
  const teile = await Promise.all(ts.map((t) => holeJSON(`${URL.smard}${filter}/DE/${filter}_DE_hour_${t}.json`, { name: `SMARD ${filter} Woche` }).then((d) => d.series || []).catch(() => [])));
  const serie = teile.flat().filter((p) => p[1] != null);
  if (!serie.length) throw new Error('SMARD: alle Wochendateien leer oder Fehler');
  cacheSetze(key, serie); return serie;
}

/* Heatmap-Matrix Wochentag × Stunde (Ortszeit), Mittelwert */
export function wochenMatrix(serie) {
  const sum = Array.from({ length: 7 }, () => Array(24).fill(0)), n = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const [t, v] of serie) { const d = new Date(t); const tag = (d.getDay() + 6) % 7; sum[tag][d.getHours()] += v; n[tag][d.getHours()]++; }
  return sum.map((z, d) => z.map((s, h) => n[d][h] ? s / n[d][h] : null));
}

/* Open-Meteo: 6 Orte, 8 Tage stündlich (8. Tag nur, damit Folgen am Ende nicht abgeschnitten werden, Prüfung #23).
 * Zeit als Unix-Sekunden in UTC (Prüfung #25: kein Ortszeit-Text ohne Offset). */
export async function wetterOrte() {
  const lat = ORTE_WETTER.map((o) => o.lat).join(','), lon = ORTE_WETTER.map((o) => o.lon).join(',');
  const d = await holeJSON(`${URL.openMeteo}?latitude=${lat}&longitude=${lon}&hourly=wind_speed_100m,shortwave_radiation,temperature_2m&forecast_days=8&timezone=GMT&timeformat=unixtime&wind_speed_unit=ms`, { name: 'Open-Meteo 6 Orte' });
  const liste = Array.isArray(d) ? d : [d];
  if (!liste.length || !liste[0].hourly) throw new Error('Open-Meteo: unerwartetes Format');
  return liste;
}

/* Vereinfachte Leistungskurve Wind (eigene Annahme): 0 unter 3 m/s, kubisch bis 12 m/s, voll bis 25 m/s */
const windCF = (v) => v == null ? null : v < 3 ? 0 : v >= 25 ? 0 : v >= 12 ? 1 : ((v ** 3 - 27) / (1728 - 27));

/* Dunkelflaute-Index: je Stunde (Wind+Solar geschätzt) / Last geschätzt.
 * inst: { won, woff, pv } in GW · lastProfil: Matrix[7][24] in MW
 * ist: { wind_mw, solar_mw, last_mw, t } aktuelle Werte: Wind kalibriert die Windschätzung (Prüfung #22),
 * last_mw skaliert das Lastprofil auf die Ist-Last (Prüfung #21). tageMax: angezeigte Tage. */
const zeitMs = (z) => typeof z === 'number' ? z * 1000 : Date.parse(z);
export function dunkelflaute(orte, inst, lastProfil, ist, tageMax = 7) {
  const zeiten = orte[0].hourly.time;
  const stunden = zeiten.map((z, i) => {
    const wind = mittel(orte.map((o) => windCF(o.hourly.wind_speed_100m[i])));
    const sonne = mittel(orte.map((o) => o.hourly.shortwave_radiation[i]));
    const temp = mittel(orte.map((o) => o.hourly.temperature_2m[i]));
    const d = new Date(zeitMs(z)); const last = lastProfil?.[(d.getDay() + 6) % 7]?.[d.getHours()] ?? null;
    // Wind: Onshore-Orte gemittelt, Offshore grob über Nord-Ort angenähert (eigene Annahme)
    const nordCF = windCF(orte[0].hourly.wind_speed_100m[i]);
    const windMw = wind == null ? null : (wind * inst.won + (nordCF ?? wind) * inst.woff) * 1000;
    const solarMw = (sonne ?? 0) / 1000 * 0.8 * inst.pv * 1000;
    return { t: d.getTime(), windMw, solarMw, last, temp, wind, sonne };
  });
  const naechste = (t) => stunden.reduce((b, x) => Math.abs(x.t - t) < Math.abs(b.t - t) ? x : b, stunden[0]);
  // Kalibrierung nur des Winds an der Ist-Einspeisung (Stunde, die am nächsten liegt)
  let faktor = 1, kalibriert = false;
  if (ist?.wind_mw != null && ist.t) {
    const s = naechste(ist.t);
    if (s && s.windMw > 500 && Math.abs(s.t - ist.t) < 3 * 3600e3) { faktor = Math.max(0.4, Math.min(2.5, ist.wind_mw / s.windMw)); kalibriert = true; }
  }
  // Lastprofil auf die Ist-Last skalieren (Herbstwochen drücken das Profil)
  let lastFaktor = 1, lastSkaliert = false;
  if (ist?.last_mw && ist.t) {
    const d = new Date(ist.t); const p = lastProfil?.[(d.getDay() + 6) % 7]?.[d.getHours()];
    if (p > 1000) { lastFaktor = Math.max(0.8, Math.min(1.5, ist.last_mw / p)); lastSkaliert = true; }
  }
  for (const s of stunden) {
    s.mw = s.windMw == null ? null : s.windMw * faktor + s.solarMw;
    if (s.last != null) s.last *= lastFaktor;
    s.anteil = s.mw != null && s.last ? s.mw / s.last * 100 : null;
  }
  // Tage auswerten: längste Folge < 20 % (über Tagesgrenzen fortgeführt)
  // Folge = ganze zusammenhängende Strecke < 20 %, die die Stunde enthält (auch über den angezeigten Bereich hinaus, Prüfung #23)
  let lauf = 0;
  for (const s of stunden) { lauf = s.anteil != null && s.anteil < 20 ? lauf + 1 : 0; s.lauf = lauf; }
  for (let i = stunden.length - 1, gesamt = 0; i >= 0; i--) { const s = stunden[i]; gesamt = s.lauf ? (i + 1 < stunden.length && stunden[i + 1].lauf ? gesamt : s.lauf) : 0; s.folge = gesamt; }
  const tage = new Map();
  for (const s of stunden) {
    lauf = s.folge;
    const k = new Date(s.t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const t = tage.get(k) || { tag: k, anteile: [], temps: [], maxLauf: 0 }; t.anteile.push(s.anteil); t.temps.push(s.temp); t.maxLauf = Math.max(t.maxLauf, lauf); t.ende = s.t; tage.set(k, t);
  }
  const tageListe = [...tage.values()].slice(0, tageMax).map((t) => {
    const temp = mittel(t.temps), anteil = mittel(t.anteile);
    const stufe = t.maxLauf >= 48 && temp != null && temp < 0 ? 'rot' : t.maxLauf >= 24 ? 'gelb' : anteil == null ? 'grau' : 'gruen';
    return { ...t, temp, anteil, stufe };
  });
  const ende = tageListe.length ? tage.get(tageListe[tageListe.length - 1].tag).ende : null;
  return { stunden: stunden.filter((s) => ende == null || s.t <= ende), tage: tageListe, faktor, kalibriert, lastFaktor, lastSkaliert };
}

/* NOAA Kp */
export async function kpIndex() {
  const d = await holeJSON(URL.kp, { name: 'NOAA Kp (3 h)' });
  let reihe;
  if (Array.isArray(d) && Array.isArray(d[0])) reihe = d.slice(1).map((z) => ({ t: z[0], kp: parseFloat(z[1]) }));
  else reihe = d.map((z) => ({ t: z.time_tag, kp: parseFloat(z.Kp ?? z.kp_index ?? z.kp) }));
  reihe = reihe.filter((x) => isFinite(x.kp)).map((x) => ({ t: Date.parse(x.t.replace(' ', 'T') + (x.t.endsWith('Z') ? '' : 'Z')), kp: x.kp }));
  if (!reihe.length) throw new Error('NOAA: keine Kp-Werte');
  let jetzt = null;
  try { const m = await holeJSON(URL.kp1m, { name: 'NOAA Kp (1 min)' }); const l = m[m.length - 1]; jetzt = { t: Date.parse(l.time_tag + 'Z'), kp: l.estimated_kp ?? l.kp_index }; } catch { }
  return { reihe, jetzt };
}

/* DWD-Warnungen (JSONP-Hülle entfernen) */
export async function dwdWarnungen() {
  const txt = await holeJSON(URL.dwd, { name: 'DWD Warnungen', text: true });
  const json = txt.replace(/^\s*warnWetter\.loadWarnings\(/, '').replace(/\);?\s*$/, '');
  const d = JSON.parse(json);
  const alle = [];
  for (const [zelle, liste] of Object.entries(d.warnings || {})) for (const w of liste) {
    let stufe = Math.max(0, (w.level ?? 1) - 1);
    // Gegenprüfung mit der Überschrift: „UNWETTERWARNUNG“ ≥ 3, „EXTREME UNWETTERWARNUNG“ = 4; bei Widerspruch die höhere Stufe
    const h = String(w.headline || '').toUpperCase(); const ausText = /EXTREME\S* UNWETTERWARNUNG/.test(h) ? 4 : /UNWETTERWARNUNG/.test(h) ? 3 : 0; // nicht „EXTREMER HITZE“
    if (ausText > stufe) { log('warn', `DWD: Stufe aus level (${stufe}) < Überschrift (${ausText}) – höhere genommen`); stufe = ausText; }
    alle.push({ ...w, zelle, stufe });
  }
  return { zeit: d.time, alle };
}
export function warnungenFuer(dwd, ebene) {
  const f = ebene === 'ohv' ? (w) => /Oberhavel/.test(w.regionName || '') : ebene === 'bb' ? (w) => w.state === 'Brandenburg' : () => true;
  return dwd.alle.filter(f);
}
