/* Blackout-Kieker · Hilfsfunktionen: Logbuch, Abruf mit Zeitlimit, Formatierung, Ampel, kleine SVG-Diagramme */
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Logbuch (Laufzeit) ---------- */
const LOGKEY = 'blackout.log';
let logbuch = []; try { logbuch = JSON.parse(localStorage.getItem(LOGKEY) || '[]'); } catch { }
const logHoerer = new Set();
export function log(art, text) {
  logbuch.unshift({ t: Date.now(), art, text: String(text).slice(0, 400) });
  if (logbuch.length > 300) logbuch.length = 300;
  try { localStorage.setItem(LOGKEY, JSON.stringify(logbuch)); } catch { }
  logHoerer.forEach((f) => f());
}
export const logEintraege = () => logbuch;
export function logLeeren() { logbuch = []; try { localStorage.removeItem(LOGKEY); } catch { } log('info', 'Logbuch geleert'); }
export const aufLog = (f) => logHoerer.add(f);

/* ---------- Abruf ---------- */
export async function holeJSON(url, { name = url, frist = 20000, text = false } = {}) {
  const t0 = performance.now(); const ctl = new AbortController(); const z = setTimeout(() => ctl.abort(), frist);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = text ? await r.text() : await r.json();
    const ausCache = r.headers.get('x-blackout-cache') === '1'; // vom Service Worker offline geliefert (Prüfung #30)
    log(ausCache ? 'warn' : 'abruf', `${name}: ${ausCache ? 'offline – alte Antwort aus dem Speicher' : 'ok'} (${Math.round(performance.now() - t0)} ms)`);
    return d;
  } catch (e) {
    const grund = e.name === 'AbortError' ? 'Zeitüberschreitung' : (e.message || 'Fehler');
    log('fehler', `${name}: ${grund}`);
    const f = new Error(grund); f.quelle = name; throw f;
  } finally { clearTimeout(z); }
}

/* Ergebnis-Hülle: { ok, d, grund } – Kacheln zeigen bei !ok „keine Daten“ + Grund */
export async function versuch(fn) { try { return { ok: true, d: await fn() }; } catch (e) { return { ok: false, grund: e.message || String(e) }; } }

/* Zwischenspeicher in localStorage mit Ablaufzeit */
export function cacheHole(key, maxMs) { try { const x = JSON.parse(localStorage.getItem('blackout.c.' + key) || 'null'); if (x && Date.now() - x.t < maxMs) return x.d; } catch { } return null; }
export function cacheSetze(key, d) { try { localStorage.setItem('blackout.c.' + key, JSON.stringify({ t: Date.now(), d })); } catch { } }

/* ---------- Formatierung ---------- */
export const zahl = (v, st = 0) => v == null || !isFinite(v) ? '–' : Number(v).toLocaleString('de-DE', { minimumFractionDigits: st, maximumFractionDigits: st });
export const gw = (mw) => mw == null ? '–' : zahl(mw / 1000, 1) + ' GW';
export function zeit(t, mitDatum = true) {
  if (t == null) return '–'; const d = new Date(t);
  return d.toLocaleString('de-DE', mitDatum ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
}
export function alter(t) {
  if (t == null) return ''; const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'gerade eben'; if (m < 60) return `vor ${m} min`; const h = Math.round(m / 60); if (h < 48) return `vor ${h} h`; return `vor ${Math.round(h / 24)} Tagen`;
}
export const median = (a) => { const s = a.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const mittel = (a) => { const s = a.filter((x) => x != null && isFinite(x)); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null; };

/* ---------- Ampel ---------- */
export const STUFEN = {
  gruen: { rang: 1, text: 'normal', sym: '✓' },
  gelb: { rang: 2, text: 'auffällig', sym: '!' },
  rot: { rang: 3, text: 'stark auffällig', sym: '✕' },
  grau: { rang: 0, text: 'keine Daten', sym: '?' },
  info: { rang: 0, text: 'Hinweis', sym: 'i' },
};
export function badge(stufe, text) {
  const s = STUFEN[stufe] || STUFEN.grau;
  return `<span class="ampel ${stufe}" role="img" aria-label="${esc(s.text)}"><b aria-hidden="true">${s.sym}</b> ${esc(text ?? s.text)}</span>`;
}
export function belegMarke(b) {
  const t = { norm: 'Norm/Quelle', eigen: 'eigene Schwelle', unbest: 'unbestätigt' }[b] || b;
  return `<span class="beleg ${esc(b)}">${esc(t)}</span>`;
}
export const keineDaten = (grund) => `<div class="leer"><b>keine Daten</b><br><small>${esc(grund || 'unbekannter Grund')}</small></div>`;

/* ---------- SVG-Diagramme ---------- */
/* Liniendiagramm. reihen: [{ punkte: [[x,y],…], klasse, name }], opts: { yMin, yMax, linien: [{y, klasse, text}], band: [{y0,y1,klasse}], xFormat, hoehe } */
export function linie(reihen, o = {}) {
  const B = 640, H = o.hoehe || 200, L = 46, R = 8, T = 10, U = 22;
  const alle = reihen.flatMap((r) => r.punkte || (r.flaeche || []).flatMap((q) => [[q[0], q[1]], [q[0], q[2]]])).filter((p) => p && p[1] != null && isFinite(p[1]));
  if (!alle.length) return keineDaten(o.leer || 'keine Werte im Zeitraum');
  const xs = alle.map((p) => p[0]); let x0 = o.xMin ?? Math.min(...xs), x1 = o.xMax ?? Math.max(...xs); if (x1 === x0) x1 = x0 + 1;
  let y0 = o.yMin ?? Math.min(...alle.map((p) => p[1])), y1 = o.yMax ?? Math.max(...alle.map((p) => p[1])); if (y1 === y0) { y1 += 1; y0 -= 1; }
  const X = (x) => L + (x - x0) / (x1 - x0) * (B - L - R), Y = (y) => T + (1 - (Math.max(y0, Math.min(y1, y)) - y0) / (y1 - y0)) * (H - T - U);
  let s = `<svg viewBox="0 0 ${B} ${H}" class="diagramm" role="img" aria-label="${esc(o.titel || 'Diagramm')}">`;
  for (const b of o.band || []) s += `<rect x="${L}" width="${B - L - R}" y="${Y(b.y1)}" height="${Math.max(0, Y(b.y0) - Y(b.y1))}" class="${b.klasse}"/>`;
  const ticks = o.yTicks || 4;
  for (let i = 0; i <= ticks; i++) { const v = y0 + (y1 - y0) * i / ticks; s += `<line x1="${L}" x2="${B - R}" y1="${Y(v)}" y2="${Y(v)}" class="gitter"/><text x="${L - 4}" y="${Y(v) + 4}" class="achse" text-anchor="end">${esc((o.yFormat || ((v) => zahl(v, 0)))(v))}</text>`; }
  for (const l of o.linien || []) if (l.y >= y0 && l.y <= y1) s += `<line x1="${L}" x2="${B - R}" y1="${Y(l.y)}" y2="${Y(l.y)}" class="${l.klasse || 'marke'}"/>${l.text ? `<text x="${B - R - 2}" y="${Y(l.y) - 3}" class="achse" text-anchor="end">${esc(l.text)}</text>` : ''}`;
  const xf = o.xFormat || ((x) => zeit(x * 1000, false)); const n = 5;
  for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; s += `<text x="${X(x)}" y="${H - 6}" class="achse" text-anchor="${i === 0 ? 'start' : i === n ? 'end' : 'middle'}">${esc(xf(x))}</text>`; }
  for (const r of reihen) {
    if (r.flaeche) { // Min/Max-Fläche: punkte [x, lo, hi]
      const p = r.flaeche.filter((q) => q[1] != null); if (p.length < 2) continue;
      s += `<path class="${r.klasse}" d="M${p.map((q) => `${X(q[0]).toFixed(1)},${Y(q[2]).toFixed(1)}`).join('L')}L${p.slice().reverse().map((q) => `${X(q[0]).toFixed(1)},${Y(q[1]).toFixed(1)}`).join('L')}Z"/>`; continue;
    }
    let d = '', an = false;
    for (const [x, y] of r.punkte) { if (y == null || !isFinite(y)) { an = false; continue; } d += (an ? 'L' : 'M') + X(x).toFixed(1) + ',' + Y(y).toFixed(1); an = true; }
    s += `<path d="${d}" class="${r.klasse || 'reihe1'}" fill="none"/>`;
  }
  return s + '</svg>' + (reihen.some((r) => r.name) ? `<div class="legende">${reihen.filter((r) => r.name).map((r) => `<span><i class="${r.klasse}"></i>${esc(r.name)}</span>`).join('')}</div>` : '');
}

/* Balken (horizontal), werte: [{name, wert, text}] */
export function balken(werte, { einheit = '', st = 1 } = {}) {
  const max = Math.max(...werte.map((w) => Math.abs(w.wert || 0)), 0.001);
  return `<div class="balken">${werte.map((w) => {
    const p = Math.abs(w.wert || 0) / max * 50; const neg = (w.wert || 0) < 0;
    return `<div class="bz"><span class="bn">${esc(w.name)}</span><span class="bb"><i class="${neg ? 'neg' : 'pos'}" style="${neg ? `right:50%;width:${p}%` : `left:50%;width:${p}%`}"></i></span><span class="bw">${esc(w.text ?? zahl(w.wert, st) + ' ' + einheit)}</span></div>`;
  }).join('')}</div>`;
}

/* Heatmap Wochentag × Stunde. matrix[7][24] (Mo=0) */
export function heatmap(matrix, { format = (v) => zahl(v / 1000, 1), titel = 'Heatmap', markiere = [] } = {}) {
  const alle = matrix.flat().filter((v) => v != null); if (!alle.length) return keineDaten('keine Werte');
  const mn = Math.min(...alle), mx = Math.max(...alle);
  const TAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const cw = 24, ch = 26, L = 28, T = 16, B = L + 24 * cw + 4, H = T + 7 * ch + 4;
  let s = `<svg viewBox="0 0 ${B} ${H}" class="diagramm heat" role="img" aria-label="${esc(titel)}">`;
  for (let h = 0; h < 24; h += 3) s += `<text x="${L + h * cw + cw / 2}" y="11" class="achse" text-anchor="middle">${h}</text>`;
  matrix.forEach((zeile, d) => {
    s += `<text x="${L - 4}" y="${T + d * ch + ch / 2 + 4}" class="achse" text-anchor="end">${TAGE[d]}</text>`;
    zeile.forEach((v, h) => {
      if (v == null) return; const q = (v - mn) / (mx - mn || 1);
      const mark = markiere.some(([md, mh]) => md === d && mh === h);
      s += `<rect x="${L + h * cw}" y="${T + d * ch}" width="${cw - 1}" height="${ch - 1}" rx="3" style="fill:var(--heat);fill-opacity:${(0.08 + q * 0.92).toFixed(2)}" ${mark ? 'class="heatmark"' : ''}><title>${TAGE[d]} ${h}–${h + 1} Uhr: ${esc(format(v))}</title></rect>`;
    });
  });
  return s + `</svg><div class="legende"><span>hell = ${esc(format(mn))}</span><span>dunkel = ${esc(format(mx))}</span></div>`;
}
