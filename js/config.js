/* Blackout-Kieker · Konfiguration: Version, Adressen, Schwellen (mit Belegstand), Orte, Ereignisse.
 * Belegstand: 'norm' = Norm/Quelle belegt · 'eigen' = eigene Schwelle · 'unbest' = unbestätigt */
export const VERSION = '0.5.0';
/* App-eigener Präfix für den Gerätespeicher (Prüfung #20) */
export const SPEICHER = 'blackout-kieker.';

export const AENDERUNGEN = [
  { v: '0.5.0', datum: '29.11.2026', text: 'Netzfrequenz fast live: Home Assistant holt die Energy-Charts-Referenz jede Minute (REST-Sensor), die App nutzt sie bevorzugt (ca. 1–2 min Verzug statt bis zu 1 h). Abgleich mit den eigenen Wechselrichtern damit dauerhaft möglich. Fällt HA aus, gilt wie bisher der stündliche Daten-Roboter.' },
  { v: '0.4.0', datum: '29.11.2026', text: 'Neues, einfacheres Design: blauer Himmel, Startseite mit den wichtigsten Kacheln auf einen Blick (Gesamtampel, Frequenz, Zuhause, Preis, Dunkelflaute, Gas, Ausland, Weltraumwetter, Unwetter, Vorsorge). Details eine Ebene tiefer (Kachel antippen). Kurzfazit, Ereignisse und Karte unter Mehr → Region. Leiste mit 5 Bereichen.' },
  { v: '0.3.0', datum: '28.11.2026', text: 'Prüfbefunde umgesetzt: Altersprüfung für alle Indikatoren, Gesamtampel „unvollständig“, DWD nur gültige Warnungen (künftige als „angekündigt“), Gas als eigene Ampel (treibt Gesamt höchstens bis Gelb, Texte und Vorgaben korrigiert), Frequenz-Ampel nur bei anhaltender Abweichung (Spitzen getrennt), Abgleich nur mit Referenz < 15 min, EASun-Median über 60 s, „veraltet“ nach last_updated, Dunkelflaute-Last auf Ist-Last skaliert, Flüsse mit Alter, CSP, eigener Speicher-Präfix, Hinweis Nicht-Admin-Benutzer, iPhone-Anmeldung mit Token-Notweg.' },
  { v: '0.2.0', datum: '28.11.2026', text: 'Design an Maggie-App angepasst; Karte und Frequenzskala korrigiert; Animationen.' },
  { v: '0.1.0', datum: '28.11.2026', text: 'Erste Fassung: Lage-Ampel, Netzfrequenz (Energy-Charts + Home Assistant), Versorgung, Dunkelflaute 7 Tage, Risiko-Uhr (SMARD), Gas ↔ Strom, Ausland, Weltraumwetter, DWD-Warnungen, Karte, Vorsorge-Checkliste, Analyse & Quellen, Logbuch, Demo-Modus (?demo).' },
];

export const HA = {
  host: '192.168.1.50',
  fern: 'homeassistant-1.tail600aa1.ts.net',
};

/* Frequenz-Sensoren in Home Assistant. glaettenSek = zeitgewichteter Median über so viele Sekunden (Ausreißer 50,07 Hz).
 * stellen = sinnvolle Nachkommastellen (EASun misst in 0,01 Hz). */
export const HA_FREQ = [
  { id: 'sensor.easun_1_wr_frequenz', name: 'Zu Hause (EASUN)', art: 'lokal, ca. 10 s', glaettenSek: 60, stellen: 2, hinweis: 'springt auffällig auf 50,07 Hz → als Rauschen behandelt (Median über 60 s)' },
  { id: 'sensor.pvsonnenb_q2721198439647_pvsonnenb_grid_frequency', name: 'Sonnenberg', art: 'Cloud, ca. 5 min', stellen: 3 },
  { id: 'sensor.pv_hohenn_q2721099261456_pv_hohenn_grid_frequency', name: 'Hohen Neuendorf', art: 'Cloud, nachts still', stellen: 3 },
  { id: 'sensor.maggie1_q0045290482504_maggie1_grid_frequency', name: 'Maggie', art: 'Cloud', stellen: 3 },
];
/* Referenz-Frequenz über Home Assistant (REST-Sensor, jede Minute; Vorlage HA-REFERENZ-SENSOR.yaml) */
export const HA_REF = { mittel: 'sensor.netzfrequenz_referenz', min: 'sensor.netzfrequenz_referenz_min', max: 'sensor.netzfrequenz_referenz_max', zeit: 'sensor.netzfrequenz_referenz_zeit' };
export const HA_IDS = [...HA_FREQ.map((f) => f.id), ...Object.values(HA_REF)];
export const VERALTET_MIN = 30; // seit 30 min keine Meldung (last_updated) = veraltet (grau)

export const URL = {
  ev: 'https://mawo5555555.github.io/Energieversorgung/data/',
  smard: 'https://www.smard.de/app/chart_data/',
  openMeteo: 'https://api.open-meteo.com/v1/forecast',
  kp: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
  kp1m: 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json',
  dwd: 'https://www.dwd.de/DWD/warnungen/warnapp/json/warnings.json',
};

/* SMARD-Filter, am 28.11.2026 per curl gegen index_hour.json geprüft und mit Energy-Charts abgeglichen */
export const SMARD = { last: 410, windOn: 4067, windOff: 1225, pv: 4068, erdgas: 4071, preis: 4169, residual: 4359 };

/* Dunkelflaute-Orte (Open-Meteo) */
export const ORTE_WETTER = [
  { name: 'Nord (Husum)', lat: 54.48, lon: 9.05 },
  { name: 'Ost (Cottbus)', lat: 51.76, lon: 14.33 },
  { name: 'Süd (Augsburg)', lat: 48.37, lon: 10.9 },
  { name: 'West (Münster)', lat: 51.96, lon: 7.63 },
  { name: 'Mitte (Kassel)', lat: 51.31, lon: 9.48 },
  { name: 'Oberhavel (Oranienburg)', lat: 52.754, lon: 13.237 },
];

/* Schwellen. Jede mit Begründung und Belegstand (wird in der App angezeigt). */
export const SCHWELLEN = [
  { key: 'freq', titel: 'Netzfrequenz Δf (Abweichung von 50 Hz)', stufen: '1-min-Mittel: < 100 mHz grün · 100–200 mHz gelb · > 200 mHz rot – Stufe gilt erst, wenn ≥ 2 Minuten in Folge sie erreichen', beleg: 'eigen',
    text: 'Eigene Ampel, angelehnt an ENTSO-E-Grenzen. Einzelne 1-s-Spitzen zählen nicht (werden als „Spitze“ gezeigt), weil Netzgrenzen dauerhafte Abweichungen meinen (unbestätigt, gegen VO (EU) 2017/1485 prüfen). Referenz älter als 90 min = veraltet; Abgleich mit eigenen Wechselrichtern nur mit Referenz jünger als 15 min. 50 Hz Soll ist belegt (2 Quellen). Das „±200 mHz Normalband“ ist NICHT bestätigt: ein Netzdokument nennt 180 mHz stationär, ein ENTSO-E-Papier 49,5–50,5 Hz (Recherche r5, Frage 4). Ampel nutzt die Referenz (Energy-Charts); eigene Wechselrichter geben nur einen Hinweis, wenn mehrere Standorte UND die Referenz abweichen.' },
  { key: 'freqgrenzen', titel: 'Frequenz-Marken in der Band-Grafik', stufen: '±50 mHz · ±200 mHz · 49,8 · 49,0 · 47,5 Hz', beleg: 'unbest',
    text: '±50 mHz: Standardfrequenzbereich der SO GL (unbestätigt). ±200 mHz: Grenze dauerhafte Abweichung (unbestätigt; Quellen nennen 180 mHz bzw. 49,5–50,5 Hz). 49,8 Hz Notfallmaßnahmen: unbestätigt (AT-Systemschutzplan, Suchauszug; Ereignis 10.1.2019 belegt). 49,0 Hz Beginn Unterfrequenz-Lastabwurf: unbestätigt (nur Suchauszüge). 47,5 Hz Trennung der Erzeugung: belegt (2 Quellen). Vor Weitergabe ENTSO-E SO GL (VO (EU) 2017/1485) prüfen.' },
  { key: 'preis', titel: 'Börsenpreis Day-Ahead', stufen: '< 300 grün · 300–600 gelb · > 600 €/MWh rot; letzter Preispunkt älter als 2 h = veraltet', beleg: 'eigen',
    text: 'Eigene Schwelle als Knappheitssignal. Referenz belegt (2 Quellen): 12.12.2024 Spitze über 900 €/MWh, Lieferstunde 17–18 Uhr, Marktkapazität ca. 3,4 GW (BNetzA 21.10.2025). Die BNetzA sah die Versorgung trotzdem „zu jedem Zeitpunkt gewährleistet“. Hoher Preis heißt also nicht Ausfall.' },
  { key: 'dunkel', titel: 'Dunkelflaute (Wind + Sonne im Verhältnis zur Last)', stufen: '< 20 % über ≥ 24 h gelb · ≥ 48 h und Kälte (Tagesmittel < 0 °C) rot', beleg: 'eigen',
    text: 'Eigene Schwelle und eigene grobe Schätzung: Windleistung aus Windgeschwindigkeit 100 m über eine vereinfachte Leistungskurve (Anlauf 3 m/s, Nenn 12 m/s), Solar aus Globalstrahlung, multipliziert mit installierter Leistung (Energy-Charts) und an der aktuellen Ist-Einspeisung kalibriert. Last aus dem SMARD-Wochenprofil, auf die aktuelle Ist-Last skaliert. Kalibriert wird nur der Wind. Keine amtliche Definition. Häufigkeit von Dunkelflauten in Studien widersprüchlich (unbestätigt).' },
  { key: 'gas', titel: 'Gasspeicher', stufen: 'eigene Gas-Ampel – grün: bei gleichbleibender Ausspeicherung bis 1.2. über 30 % · gelb: 30 % würden vor dem 1.2. erreicht · rot: Reichweite < 30 Tage. In der Gesamtampel höchstens Gelb.', beleg: 'eigen',
    text: 'Eigene Schwelle, angelehnt an eine frühere Vorgabe 30 % zum 1.2. (unbestätigt, 1 Quelle; Vorgaben laufen nach Presseberichten Ende 2026 aus, unbestätigt). Vorgabe zum 1.11.: 80 % je Speicheranlage (45 % bei sechs Anlagen), daraus rechnerisch ca. 70 % Gesamtwert (belegt, 2 Quellen). Die Reichweite der Energieversorgung-App gilt bei gleichbleibender Ausspeicherung der letzten 7 Tage – Importe, LNG und Inlandsförderung laufen dabei wie bisher weiter. Sie ist keine Prognose eines Mangels. Gasmangel → Stromausfall ist als Mechanismus unbestätigt; darum treibt Gas die Strom-Gesamtampel höchstens bis Gelb.' },
  { key: 'kp', titel: 'Weltraumwetter (Kp-Index)', stufen: '3-h-Kp ≥ 7 gelb (G3) · ≥ 8 rot (G4); älter als 6 h = veraltet', beleg: 'norm',
    text: 'Stufen der NOAA-Skala für geomagnetische Stürme (G3 = Kp 7, G4 = Kp 8). Die Zuordnung zur Ampel ist eigene Wahl. Ein Supersturm gilt als sehr selten (Schweizer Dossier, unbestätigt).' },
  { key: 'dwd', titel: 'DWD-Unwetterwarnung (Ebene)', stufen: 'gültige Warnung Stufe 3 (Unwetter) gelb · Stufe 4 (extremes Unwetter) rot; künftige nur als „angekündigt“', beleg: 'eigen',
    text: 'Warnstufen sind amtlich (DWD). Die Zuordnung zur Ampel ist eigene Wahl. Umrechnung des JSON-Feldes „level“ in die DWD-Stufe (Stufe = level − 1) aus Beobachtung abgeleitet (leichter Frost = level 2) – unbestätigt.' },
];
export const BELEG = { norm: 'Norm/Quelle', eigen: 'eigene Schwelle', unbest: 'unbestätigt' };

/* Ebenen */
export const EBENEN = {
  ohv: { name: 'Oberhavel', zentrum: [52.754, 13.237], zoom: 10,
    fazit: ['Netzbetreiber überwiegend E.DIS Netz, in Oranienburg die Stadtwerke.', 'Belegte Ausfallzahlen für den Kreis fehlen; SAIDI für E.DIS nicht ermittelt.', 'Kreis plant 20 Katastrophenschutz-Leuchttürme (unbestätigt); Standortliste nicht veröffentlicht.', 'Neues Umspannwerk Oranienburg-Nord: fertig Ende 2027 oder Anfang 2028.'] },
  bb: { name: 'Brandenburg', zentrum: [52.45, 13.4], zoom: 8,
    fazit: ['Erneuerbare 2025: 54,9 % der Einspeisung, Wind 33,8 %.', 'Land baut rund 300 Anlaufstellen („Leuchttürme“) für lange Stromausfälle.', 'Brandanschlag Tesla Grünheide 2024: Werk ca. 6 Tage ohne Strom.', 'SAIDI Brandenburg nicht ermittelt (Statista: „deutlich über 20 Minuten“, unbestätigt).'] },
  de: { name: 'Deutschland', zentrum: [51.2, 10.4], zoom: 6,
    fazit: ['Kurze lokale Ausfälle sind normal: SAIDI 2024 rund 11,7 Minuten je Kunde.', 'Mehrtägige regionale Ausfälle durch Brandanschläge: Berlin 2025 und Januar 2026.', 'Großflächiger, langer Blackout: in den Quellen keiner für Deutschland dokumentiert (eigene Einordnung: sehr selten).', 'Europa zeigt, dass Großstörungen möglich sind (Iberien 2025, 2021, 2006).'] },
};

/* Ereignisse mit bekanntem Ort (aus ANALYSE.md). Koordinaten = Ortsmitte/ungefähr, nicht genauer Standort.
 * ebene: kleinste Ebene, auf der das Ereignis gezeigt wird (ohv ⊂ bb ⊂ de). */
export const EREIGNISSE = [
  { ort: 'Velten', lat: 52.692, lon: 13.176, ebene: 'ohv', art: 'ausfall', titel: 'Stromausfall Velten', text: 'ca. 2.200 Haushalte, zwei Kurzschlüsse. Datum widersprüchlich (2026 oder unklar).', beleg: 'unbestätigt' },
  { ort: 'Oranienburg', lat: 52.754, lon: 13.237, ebene: 'ohv', art: 'netz', titel: 'Umspannwerk Oranienburg-Nord (im Bau)', text: 'Stadtwerke Oranienburg; Baustart Ende März 2026, fertig Ende 2027/Anfang 2028. Investition 34,5 Mio. € (unbestätigt). Genauer Standort nicht ermittelt, Punkt = Ortsmitte.', beleg: 'belegt (Termine), Kosten unbestätigt' },
  { ort: 'Oranienburg', lat: 52.745, lon: 13.255, ebene: 'ohv', art: 'hilfe', titel: 'TAZ Oranienburg (Leuchtturm)', text: 'Ausbildungszentrum, gilt als Leuchtturm. Genauer Standort nicht geprüft, Punkt ungefähr.', beleg: 'unbestätigt' },
  { ort: 'Zehdenick', lat: 52.98, lon: 13.333, ebene: 'ohv', art: 'netz', titel: 'Umspannwerk Gransee in Zehdenick', text: 'Endpunkt der Ostsee-Havel-Leitung (50Hertz, Lubmin–Malchow). Bau ab 2027, Betrieb um 2037 (unbestätigt). Punkt = Ortsmitte.', beleg: 'belegt (Trasse), Termine unbestätigt' },
  { ort: 'Gransee', lat: 53.007, lon: 13.158, ebene: 'ohv', art: 'sturm', titel: 'Sturm Xavier, Oktober 2017', text: 'Ein Todesfall bei Gransee. Betroffene Haushalte nicht ermittelt.', beleg: 'unbestätigt' },
  { ort: 'Hennigsdorf', lat: 52.637, lon: 13.204, ebene: 'ohv', art: 'netz', titel: '380-kV-Umspannwerk Hennigsdorf (50Hertz)', text: 'Status und Netzbetreiber der Stadt nicht ermittelt. Punkt = Ortsmitte.', beleg: 'unbestätigt' },
  { ort: 'Falkensee (Havelland)', lat: 52.56, lon: 13.093, ebene: 'ohv', art: 'ausfall', titel: 'Stromausfall Falkensee, 08.10.2026', text: 'Nachbarkreis Havelland, nicht Oberhavel.', beleg: 'unbestätigt' },
  { ort: 'Grünheide', lat: 52.393, lon: 13.79, ebene: 'bb', art: 'anschlag', titel: 'Brandanschlag Tesla Grünheide, 05.03.2024', text: 'Anschlag auf Strommast; Werk ca. 6 Tage ohne Strom, Wiederversorgung 11.03.2024 20:45 durch E.DIS. Mast-Standort widersprüchlich (Steinfurt/Freienbrink vs. Gosen-Neu Zittau), Punkt = Werk.', beleg: 'belegt' },
  { ort: 'Mirow (MV)', lat: 53.276, lon: 12.81, ebene: 'bb', art: 'sturm', titel: 'Sturm Xavier 2017: Mirow/Wesenberg', text: 'Bis 24 h ohne Strom. Liegt in Mecklenburg-Vorpommern, knapp nördlich von Oberhavel.', beleg: 'unbestätigt' },
  { ort: 'Berlin-Köpenick', lat: 52.437, lon: 13.58, ebene: 'bb', art: 'ausfall', titel: 'Berlin-Köpenick, 19.02.2019', text: '34.000 Kunden, ca. 30–31 h. Kabel bei Bauarbeiten (Salvador-Allende-Brücke) beschädigt; Details widersprüchlich.', beleg: 'belegt (Umfang), Ursache unbestätigt' },
  { ort: 'Berlin-Johannisthal', lat: 52.44, lon: 13.51, ebene: 'bb', art: 'anschlag', titel: 'Brandanschlag Johannisthal/Adlershof, 09.09.2025', text: 'Fast 50.000 Kunden, bis 11.09.2025 (teils rund 60 h). Zwei Hochspannungsmasten.', beleg: 'teils unbestätigt (Recherchedateien widersprechen sich)' },
  { ort: 'Berlin-Südwest', lat: 52.42, lon: 13.25, ebene: 'bb', art: 'anschlag', titel: 'Brandanschlag Berlin-Südwest, 03.01.2026', text: '45.400 Haushalte, 2.200 Gewerbekunden; Vollversorgung um Tag 5. Kabelbrücke über den Teltowkanal; Punkt ungefähr.', beleg: 'belegt' },
  { ort: 'Emsland (Conneforde–Diele)', lat: 53.12, lon: 7.31, ebene: 'de', art: 'kaskade', titel: 'UCTE-Störung, 04.11.2006', text: 'Abschaltung der Leitung Conneforde–Diele für ein Schiff der Meyer Werft; europaweite Störung. Betroffene widersprüchlich (unbestätigt). Punkt ungefähr.', beleg: 'belegt (Ablauf)' },
];
export const ART_SYMBOL = { ausfall: '⚡', anschlag: '🔥', sturm: '🌪', netz: '🏗', hilfe: '🏠', kaskade: '⛓' };

/* Vorsorge (BBK). beleg: 'belegt' oder 'unbestätigt'. */
export const CHECKLISTE = [
  { id: 'wasser', text: 'Trinkwasser: 2 Liter pro Person und Tag (davon 0,5 l zum Kochen)', beleg: 'belegt', menge: (p) => `3 Tage: ${p * 6} l · 10 Tage: ${p * 20} l` },
  { id: 'essen3', text: 'Lebensmittel für mindestens 3 Tage (Einstieg)', beleg: 'belegt' },
  { id: 'essen10', text: 'Lebensmittel möglichst für 10 Tage (Ziel)', beleg: 'belegt', menge: (p) => `je 10 Tage: Getreide ${(3.5 * p).toFixed(1)} kg, Gemüse/Hülsenfrüchte ${(4 * p).toFixed(1)} kg, Obst/Nüsse ${(2.4 * p).toFixed(1)} kg (Mengen unbestätigt)` },
  { id: 'kuehl', text: 'Lebensmittel, die keine Kühlung brauchen', beleg: 'unbestätigt' },
  { id: 'medis', text: 'Regelmäßige Medikamente: Vorrat für mindestens 10 Tage', beleg: 'unbestätigt' },
  { id: 'warnapp', text: 'Warn-Apps NINA und KATWARN installieren und Oberhavel einstellen', beleg: 'unbestätigt' },
  { id: 'leucht', text: 'Nächste Anlaufstelle („Leuchtturm“) herausfinden – Liste für Oberhavel noch nicht veröffentlicht', beleg: 'unbestätigt' },
  { id: 'radio', text: 'Radio mit Batterie oder Kurbel, Ersatzbatterien', beleg: 'unbestätigt', hinweis: 'üblicher Ratgeber-Punkt, in der Recherche nicht geprüft' },
  { id: 'licht', text: 'Taschenlampe/Stirnlampe, Ersatzbatterien', beleg: 'unbestätigt', hinweis: 'üblicher Ratgeber-Punkt, in der Recherche nicht geprüft' },
  { id: 'bargeld', text: 'Etwas Bargeld (Kartenzahlung fällt ohne Strom aus)', beleg: 'unbestätigt', hinweis: 'in der Recherche nicht geprüft' },
  { id: 'kochen', text: 'Kochmöglichkeit ohne Strom (sicher, nur draußen oder geeignet)', beleg: 'unbestätigt', hinweis: 'in der Recherche nicht geprüft' },
  { id: 'notfallnr', text: 'Störungsnummer E.DIS notieren: 03361 7332333', beleg: 'unbestätigt', hinweis: 'nur Drittseite' },
];
