/* Blackout-Kieker · reine Auswertungslogik (ohne DOM, mit node testbar):
 * Altersprüfung, Frequenz-Ampel (anhaltend statt Spitze), zeitgewichteter Median, HA-Auswertung,
 * DWD gültig/angekündigt, Kp, Gesamtampel mit „unvollständig“ und Deckel (Gas höchstens gelb). */

export const RANG = { grau: 0, info: 0, gruen: 1, gelb: 2, rot: 3 };
const MIN = 60e3, STD = 3600e3;

/* Höchstalter je Indikator (Prüfung #2). Ältere Daten → grau „veraltet“, zählen nicht. */
export const MAX_ALTER = {
  freq: 90 * MIN,        // Frequenz-Referenz für die Ampel
  freqAbgleich: 15 * MIN, // Referenz für den Abgleich mit eigenen Wechselrichtern
  preis: 2 * STD,        // letzter Preispunkt ≤ jetzt
  dwd: 1 * STD,          // DWD-Datei (Feld time)
  kp: 6 * STD,           // letzter 3-h-Kp (Beginn des Intervalls)
  gas: 3 * 24 * STD,     // Gastag
  dunkel: 36 * STD,      // erste Stunde der Wettervorhersage
  fluesse: 3 * STD,      // cbpf-Zeitpunkt
};
export const istAlt = (t, max, jetzt = Date.now()) => t == null || !isFinite(t) || jetzt - t > max;

/* Stufe aus Abweichung in mHz: < 100 grün · 100–200 gelb · > 200 rot */
export const stufeMhz = (mhz) => mhz == null || !isFinite(mhz) ? 'grau' : mhz > 200 ? 'rot' : mhz >= 100 ? 'gelb' : 'gruen';
export const stufeAus = (wert, gelb, rot) => wert == null || !isFinite(wert) ? 'grau' : wert > rot ? 'rot' : wert >= gelb ? 'gelb' : 'gruen';
const hoeher = (a, b) => (RANG[b] > RANG[a] ? b : a);
const deckeln = (stufe, deckel) => (deckel && RANG[stufe] > RANG[deckel] ? deckel : stufe);

/* Frequenz-Referenz (Energy-Charts 1-min-Mittel/Min/Max). Prüfung #11:
 * Die Ampel nutzt die 1-min-Mittel. Eine Stufe gilt erst, wenn ≥ 2 aufeinanderfolgende Minuten sie erreichen
 * (anhaltend, ≥ 2 Messpunkte, je 60 s gemittelt). Die 1-s-Extremwerte werden nur als „Spitze“ ausgewiesen. */
export function freqAuswertung(minuten, letzter, jetzt = Date.now(), fensterMin = 15) {
  const t = letzter?.unix != null ? letzter.unix * 1000 : null;
  if (t == null) return null;
  const letzte = (minuten || []).filter((x) => x[0] * 1000 >= t - fensterMin * MIN && x[0] * 1000 <= t);
  const abwM = letzte.map((x) => Math.abs(x[1] - 50) * 1000);
  const spitze = letzte.length ? Math.max(...letzte.map((x) => Math.max(Math.abs(x[2] - 50), Math.abs(x[3] - 50)))) * 1000 : Math.abs(letzter.hz - 50) * 1000;
  let stufe = 'gruen';
  for (let i = 1; i < abwM.length; i++) stufe = hoeher(stufe, RANG[stufeMhz(abwM[i])] < RANG[stufeMhz(abwM[i - 1])] ? stufeMhz(abwM[i]) : stufeMhz(abwM[i - 1]));
  // Nur ein Messpunkt (oder nur der Einzelwert): nicht bestätigt → höchstens gelb
  if (abwM.length < 2) stufe = deckeln(stufeMhz(abwM.length ? abwM[0] : Math.abs(letzter.hz - 50) * 1000), 'gelb');
  const maxMittel = abwM.length ? Math.max(...abwM) : null;
  const spitzeEinzeln = RANG[stufeMhz(spitze)] > RANG[stufe];
  const alterMs = jetzt - t;
  return { hz: letzter.hz, t, stufe, maxMittel, spitze, spitzeEinzeln, punkte: abwM.length, alterMs,
    alt: alterMs > MAX_ALTER.freq, abgleichOk: alterMs <= MAX_ALTER.freqAbgleich,
    // Abweichung der Referenz selbst (für den Abgleich): anhaltend, nicht Spitze
    abw: RANG[stufe] >= RANG.gelb };
}

/* Zeitgewichteter Median: punkte [[ms, wert], …] aufsteigend; jeder Wert gilt, bis der nächste kommt.
 * Fenster [bis − fenster, bis]. Liefert { wert, abdeckung (ms), n } oder null. Prüfung #12. */
export function zeitMedian(punkte, bis, fenster = 60e3) {
  if (!punkte?.length) return null;
  const von = bis - fenster; const stuecke = [];
  for (let i = 0; i < punkte.length; i++) {
    const [t, v] = punkte[i]; if (v == null || !isFinite(v) || t > bis) continue;
    const ende = Math.min(i + 1 < punkte.length ? punkte[i + 1][0] : bis, bis);
    const a = Math.max(t, von); if (ende > a) stuecke.push([v, ende - a]);
  }
  if (!stuecke.length) return null;
  const ges = stuecke.reduce((s, x) => s + x[1], 0);
  stuecke.sort((x, y) => x[0] - y[0]);
  let summe = 0, wert = stuecke[stuecke.length - 1][0];
  for (const [v, d] of stuecke) { summe += d; if (summe >= ges / 2) { wert = v; break; } }
  return { wert, abdeckung: ges, n: stuecke.length };
}

/* Verlauf zeitbasiert glätten (für das 24-h-Diagramm): Raster alle schritt ms, Median über fenster. */
export function glaetteVerlauf(punkte, fenster = 60e3, schritt = 60e3) {
  if (!punkte?.length) return [];
  const aus = []; const t0 = punkte[0][0], t1 = punkte[punkte.length - 1][0];
  let i0 = 0, i1 = 0;
  for (let t = t0 + schritt; t <= t1 + schritt; t += schritt) {
    while (i0 + 1 < punkte.length && punkte[i0 + 1][0] <= t - fenster) i0++;   // letzter Punkt vor Fensterbeginn
    while (i1 + 1 < punkte.length && punkte[i1 + 1][0] <= t) i1++;            // letzter Punkt bis t
    const m = zeitMedian(punkte.slice(i0, i1 + 1), t, fenster);
    if (m) aus.push([t, m.wert]);
  }
  return aus;
}

/* Eigener Wechselrichter (HA). z = { state, lc, lu } (ms), verlauf = [[ms, wert], …] nur Änderungen.
 * Prüfung #12/#13: veraltet nach last_updated (lu); EASun: zeitgewichteter Median über 60 s;
 * Abweichung zählt nur „anhaltend“ (Median bzw. ≥ 2 Messpunkte in Folge), sonst „Spitze“. */
export function haAuswertung(f, z, verlauf, jetzt = Date.now(), veraltetMin = 30) {
  if (!z) return { ...f, fehlt: true };
  const lu = Math.max(z.lc || 0, z.lu || 0);
  const veraltet = jetzt - lu > veraltetMin * MIN;
  const roh = parseFloat(z.state);
  let hz = isFinite(roh) ? roh : null, abdeckung = null, anhaltend = false, spitze = false;
  if (f.glaettenSek) {
    const m = zeitMedian(verlauf || [], jetzt, f.glaettenSek * 1000);
    if (m) { hz = m.wert; abdeckung = m.abdeckung; }
    anhaltend = hz != null && Math.abs(hz - 50) * 1000 >= 100;
    spitze = !anhaltend && isFinite(roh) && Math.abs(roh - 50) * 1000 >= 100;
  } else {
    const l = (verlauf || []).slice(-2).map((x) => Math.abs(x[1] - 50) * 1000);
    const jetztAbw = hz != null && Math.abs(hz - 50) * 1000 >= 100;
    anhaltend = jetztAbw && l.length >= 2 && l.every((x) => x >= 100);
    spitze = jetztAbw && !anhaltend;
  }
  return { ...f, hz, roh: isFinite(roh) ? roh : null, lc: z.lc, lu, veraltet, anhaltend: anhaltend && !veraltet, spitze: spitze && !veraltet,
    sammelt: f.glaettenSek ? (abdeckung ?? 0) < f.glaettenSek * 1000 * 0.9 : false };
}

/* Preis: letzter Punkt ≤ jetzt (Sekunden-Zeitstempel). */
export function preisJetzt(verlauf, jetzt = Date.now()) {
  const v = (verlauf || []).filter((p) => p[0] * 1000 <= jetzt).pop();
  if (!v) return null;
  return { preis: v[1], t: v[0] * 1000, alt: istAlt(v[0] * 1000, MAX_ALTER.preis, jetzt) };
}

/* DWD (Prüfung #3): abgelaufene raus; gültig = begonnen und nicht beendet; angekündigt = Beginn in der Zukunft. */
export function dwdAuswertung(warnungen, zeitDatei, jetzt = Date.now()) {
  const laufend = (warnungen || []).filter((w) => !w.end || w.end > jetzt);
  const gelten = laufend.filter((w) => !w.start || w.start <= jetzt);
  const angekuendigt = laufend.filter((w) => w.start && w.start > jetzt);
  const max = gelten.reduce((m, x) => Math.max(m, x.stufe), 0);
  const maxAnk = angekuendigt.reduce((m, x) => Math.max(m, x.stufe), 0);
  const erstAnk = angekuendigt.reduce((m, x) => Math.min(m, x.start), Infinity);
  return { gelten, angekuendigt, max, maxAnk, erstAnk: isFinite(erstAnk) ? erstAnk : null,
    stufe: max >= 4 ? 'rot' : max >= 3 ? 'gelb' : 'gruen', alt: istAlt(zeitDatei, MAX_ALTER.dwd, jetzt) };
}

/* Kp (Prüfung #17): Ampel nur nach dem 3-h-Kp (NOAA-G-Skala); 1-min-Schätzung nur als Info. */
export function kpAuswertung(reihe, jetztWert, jetzt = Date.now()) {
  const l = reihe?.[reihe.length - 1]; if (!l) return null;
  return { kp: l.kp, t: l.t, schaetzung: jetztWert?.kp ?? null, stufe: l.kp >= 8 ? 'rot' : l.kp >= 7 ? 'gelb' : 'gruen', alt: istAlt(l.t, MAX_ALTER.kp, jetzt) };
}

/* Gesamtampel (Prüfung #1, #7): zählt nur aktuelle Anzeigen (stufe ≠ grau/info), „deckel“ begrenzt den Beitrag
 * (Gas höchstens gelb). Weniger als die Hälfte aktuell → grau „unvollständig“. */
export function gesamtAmpel(ind) {
  const zaehlen = ind.filter((x) => !x.nurInfo);
  const aktuell = zaehlen.filter((x) => x.stufe !== 'grau' && x.stufe !== 'info');
  const hoechste = aktuell.reduce((m, x) => hoeher(m, deckeln(x.stufe, x.deckel)), 'gruen');
  const n = zaehlen.length, k = aktuell.length;
  if (!k) return { stufe: 'grau', text: 'keine Daten', k, n, hoechste: null };
  if (k < n / 2) return { stufe: 'grau', text: `unvollständig (${k} von ${n})`, k, n, hoechste, unvollstaendig: true };
  return { stufe: hoechste, text: null, k, n, hoechste };
}
