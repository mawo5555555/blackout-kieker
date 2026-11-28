# Blackout-Kieker (v0.3.0)

PWA für Oberhavel, Brandenburg und Deutschland. Die App zeigt Ist-Werte und Indikatoren mit einer offenen Ampel. Sie zeigt keine Wahrscheinlichkeiten. Die Spezifikation steht in `../APP-KONZEPT.md`, die Inhalte stammen aus `../ANALYSE.md`.

## Aufbau
```
index.html, app.css, manifest.webmanifest, sw.js
js/app.js      Oberfläche, Seiten, Indikatoren zusammenstellen
js/logik.js    reine Auswertung (Altersprüfung, Frequenz-Ampel, Zeitmedian, DWD, Gesamtampel) – mit node testbar
js/config.js   Version, Änderungsliste, HA-Sensoren, Schwellen mit Belegstand, Ebenen, Ereignisse (Karte), Checkliste
js/util.js     Logbuch, Abruf mit Zeitlimit, Formatierung, SVG-Diagramme (Linie, Balken, Heatmap)
js/daten.js    Datenquellen und Auswertung (SMARD, Open-Meteo, NOAA, DWD, Dunkelflaute-Index)
js/ha.js       Home Assistant: WebSocket, OAuth, Token-Notweg, subscribe_entities, Verlauf, Demo
js/md.js       kleiner Markdown-Leser für content/ANALYSE.md
content/ANALYSE.md   Kopie der Analyse (bei Änderungen neu kopieren)
data/*.json    vom Daten-Roboter geschrieben
scripts/fetch.py     Daten-Roboter (Python 3.9+, nur Standardbibliothek)
vendor/leaflet-1.9.4/  Leaflet 1.9.4 (unpkg), lokal für den Offline-Start
icons/         SVG- und PNG-Icons
.github-workflow-vorlage.yml   Vorlage für einen stündlichen GitHub-Action-Lauf, NICHT aktiv
```

## Datenwege
| Weg | Quelle | Inhalt |
|---|---|---|
| Browser direkt (CORS offen) | Energieversorgung-App `mawo5555555.github.io/Energieversorgung/data/` | Strom/Preis (SMARD), Gasspeicher, Reichweite, Nachbarländer, Wetter, Ersatz-Frequenz |
| Browser direkt | SMARD (Filter 410 Netzlast, 4359 Residuallast; geprüft: 4067, 1225, 4068, 4071, 4169) | Risiko-Uhr, Lastprofil |
| Browser direkt | Open-Meteo (6 Orte, Wind 100 m, Strahlung, Temperatur, 7 Tage) | Dunkelflaute |
| Browser direkt | NOAA SWPC (Kp), DWD `warnings.json` (JSONP) | Weltraumwetter, Unwetter |
| Daten-Roboter → `data/` | Energy-Charts (kein CORS): Frequenz (1-min-Mittel/Min/Max), public_power, cbpf, signal, Prognose Wind/Solar, installierte Leistung | Netz, Versorgung, Ausland |
| Home Assistant (WebSocket, nur lesend) | 4 Frequenz-Sensoren, Verlauf 24 h über `history/history_during_period` | eigene Messung |

Jede Datei des Roboters hat das Feld `stand`. Fehler je Quelle stehen in `data/fehler.json`. Das Skript bricht nie ab.
Jede Kachel zeigt bei Fehlern „keine Daten“ und den Grund. Alle Abrufe und Fehler stehen im Logbuch (Mehr → Logbuch).

## Lokal starten
```
cd blackout-analyse/app
python3 scripts/fetch.py          # Daten holen (ca. 30 s)
python3 -m http.server 8791       # dann http://localhost:8791/
```
- Demo ohne Home Assistant: `http://localhost:8791/?demo` (HA-Werte sind Beispielwerte und deutlich markiert).
- Anmeldung bei Home Assistant: Mehr → Home Assistant. Lokal über `ws://192.168.1.50`, sonst über Tailscale. Auf einer https-Seite geht nur der Tailscale-Weg (wss).

## Sicherheit (lokal)
- Content-Security-Policy per `<meta>` in `index.html`: nur eigene Dateien, die genutzten Datenquellen, Home Assistant (`192.168.1.50`, Tailscale-Adresse) und OSM-Kacheln. Eine andere HA-Adresse muss dort ergänzt werden. Blockierte Abrufe stehen im Logbuch („CSP blockiert“).
- Der HA-Zugang liegt im Gerätespeicher unter `blackout-kieker.ha.zugang` (alter Schlüssel `blackout.ha` wird beim Start übernommen und gelöscht).
- iPhone-Home-Bildschirm: Die Anmeldung über die HA-Seite kehrt dort oft nicht in die App zurück. Die App erkennt den Modus und empfiehlt den Token-Weg.

## Vor Veröffentlichung
- **Eigene Domain oder Subdomain** (oder eigenes Pages-Konto / Cloudflare Pages) statt der gemeinsamen Origin `mawo5555555.github.io`. Unter github.io teilen alle Pages-Repos desselben Kontos denselben Gerätespeicher – jede andere App dort könnte den HA-Zugang lesen. Ein Schlüssel-Präfix schützt davor nicht.
- **Eigener HA-Benutzer ohne Admin-Rechte** nur für diese App. Der gespeicherte Zugang (Refresh- oder Langzeit-Token) hat alle Rechte dieses Benutzers.
- CSP in `index.html` an die endgültigen Adressen anpassen (`connect-src`).
- CORS für `/auth/token` von der neuen Origin aus prüfen; OAuth auf dem iPhone als Home-Bildschirm-App testen.
- Veröffentlichung (GitHub Pages) und das Aktivieren des Workflows nur nach OK des Nutzers.

## Offen / Hinweise
- Die Frequenz-Referenz ist kein Live-Wert. Der Daten-Roboter läuft stündlich (lokal nur bei Aufruf).
- Bei cbpf und beim Handelssaldo ist das Vorzeichen (Import/Export) unbestätigt.
- Die Umrechnung des DWD-Felds `level` in die Warnstufe ist unbestätigt.
- Der Dunkelflaute-Index ist eine eigene, grobe Schätzung (Leistungskurve, Kalibrierung an der Ist-Einspeisung).
- NINA, GIE AGSI+ direkt und netztransparenz.de fehlen. Sie brauchen einen Proxy oder Key. Der Cloudflare-Worker wurde nicht angefasst.
