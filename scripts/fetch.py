#!/usr/bin/env python3
"""Blackout-Kieker · Daten-Roboter (nur Python-Standardbibliothek, ab 3.9).

Holt Energy-Charts-Daten (Fraunhofer ISE, CC BY 4.0), die im Browser wegen CORS nicht
direkt abrufbar sind, und schreibt sie verdichtet nach app/data/*.json.
Jede Datei hat das Feld "stand" (UTC, ISO). Fehler je Quelle landen in data/fehler.json,
das Skript bricht nie ab (Exit-Code immer 0).

Aufruf:  python3 app/scripts/fetch.py
"""
import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASIS = "https://api.energy-charts.info"
HIER = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HIER, "..", "data"))
UA = "Blackout-Kieker-Datenroboter/0.1 (privat, nicht kommerziell)"
QUELLE = "Energy-Charts (Fraunhofer ISE), CC BY 4.0"
PAUSE = 3  # Sekunden zwischen Abrufen (Energy-Charts antwortet sonst mit 429)

fehler = []
status = {}


def jetzt_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def hole(pfad, versuche=3):
    """JSON von Energy-Charts holen, bei 429/5xx mit Pause erneut versuchen."""
    url = BASIS + pfad
    letzter = None
    for i in range(versuche):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=90) as r:
                daten = json.loads(r.read().decode("utf-8"))
            time.sleep(PAUSE)
            return daten
        except urllib.error.HTTPError as e:
            letzter = "HTTP %s bei %s" % (e.code, pfad)
            if e.code in (429, 500, 502, 503, 504) and i + 1 < versuche:
                time.sleep(15 * (i + 1))
                continue
            break
        except Exception as e:  # Netz, Zeitüberschreitung, JSON
            letzter = "%s: %s (%s)" % (type(e).__name__, e, pfad)
            if i + 1 < versuche:
                time.sleep(5)
                continue
    raise RuntimeError(letzter)


def schreibe(name, obj):
    obj = dict(obj)
    obj.setdefault("stand", jetzt_iso())
    pfad = os.path.join(DATA, name)
    tmp = pfad + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, pfad)


def schritt(name, funktion):
    t0 = time.time()
    try:
        funktion()
        status[name] = {"ok": True, "dauer_s": round(time.time() - t0, 1)}
        print("ok     ", name)
    except Exception as e:
        msg = str(e) or type(e).__name__
        fehler.append({"quelle": name, "fehler": msg, "zeit": jetzt_iso()})
        status[name] = {"ok": False, "fehler": msg}
        print("FEHLER ", name, msg, file=sys.stderr)
        traceback.print_exc()


def r(x, n=1):
    return None if x is None else round(x, n)


# ---------------- Netzfrequenz heute (1-s-Werte → 1-min-Mittel/Min/Max) ----------------
def frequenz():
    d = hole("/frequency?region=DE-Freiburg")
    ts, hz = d.get("unix_seconds") or [], d.get("data") or []
    if not ts:
        raise RuntimeError("keine Frequenzwerte")
    minuten = {}
    for t, v in zip(ts, hz):
        if v is None or not (45 < v < 55):
            continue
        m = int(t // 60) * 60
        a = minuten.get(m)
        if a is None:
            minuten[m] = [v, v, v, 1]
        else:
            a[0] += v
            a[1] = min(a[1], v)
            a[2] = max(a[2], v)
            a[3] += 1
    reihe = [[m, round(a[0] / a[3], 4), round(a[1], 4), round(a[2], 4)] for m, a in sorted(minuten.items())]
    alle = [v for v in hz if v is not None and 45 < v < 55]
    abw = [abs(v - 50) * 1000 for v in alle]
    letzt_i = max(i for i, v in enumerate(hz) if v is not None)
    schreibe("frequenz_heute.json", {
        "quelle": QUELLE + ", Messpunkt DE-Freiburg",
        "einheit": "Hz",
        "aufloesung": "1-Minuten-Mittel, dazu Minimum und Maximum der 1-s-Werte",
        "spalten": ["unix", "mittel", "min", "max"],
        "letzter": {"unix": ts[letzt_i], "hz": hz[letzt_i]},
        "tag": {
            "werte": len(alle),
            "min": min(alle), "max": max(alle),
            "mittel": round(sum(alle) / len(alle), 4),
            "max_abw_mhz": round(max(abw), 1),
            "sek_ueber_50mhz": sum(1 for x in abw if x > 50),
            "sek_ueber_100mhz": sum(1 for x in abw if x > 100),
            "sek_ueber_200mhz": sum(1 for x in abw if x > 200),
        },
        "minuten": reihe,
    })


# ---------------- Erzeugung, Last, Residuallast, Erdgas, Handelssaldo ----------------
NAMEN = {
    "Load": "last", "Residual load": "residuallast", "Fossil gas": "erdgas",
    "Wind onshore": "wind_onshore", "Wind offshore": "wind_offshore", "Solar": "solar",
    "Fossil brown coal / lignite": "braunkohle", "Fossil hard coal": "steinkohle",
    "Biomass": "biomasse", "Hydro Run-of-River": "laufwasser",
    "Cross border electricity trading": "handelssaldo",
    "Renewable share of load": "ee_anteil_last", "Renewable share of generation": "ee_anteil_erzeugung",
}
NICHT_ERZEUGUNG = {"Load", "Residual load", "Renewable share of load", "Renewable share of generation",
                   "Cross border electricity trading", "Hydro pumped storage consumption"}


def strommix():
    d = hole("/public_power?country=de")
    ts = d.get("unix_seconds") or []
    typen = d.get("production_types") or []
    if not ts or not typen:
        raise RuntimeError("leere Antwort public_power")
    # letzter Zeitpunkt, an dem Last vorliegt
    # letzter Zeitpunkt, an dem Last, Wind an Land, Wind auf See und Solar alle vorliegen (Prüfung #24)
    def reihe0(n):
        return next((p["data"] for p in typen if p["name"] == n), None)
    pflicht = [x for x in (reihe0(n) for n in ("Load", "Wind onshore", "Wind offshore", "Solar")) if x is not None]
    last = reihe0("Load")
    idx = max((i for i in range(len(last or [])) if all(i < len(x) and x[i] is not None for x in pflicht)), default=None)
    if idx is None:  # Ersatz: nur Last
        idx = max((i for i, v in enumerate(last or []) if v is not None), default=None)
    if idx is None:
        raise RuntimeError("keine Lastwerte")
    werte, erzeugung = {}, 0.0
    for p in typen:
        v = p["data"][idx] if idx < len(p["data"]) else None
        if p["name"] in NAMEN:
            werte[NAMEN[p["name"]]] = r(v)
        if p["name"] not in NICHT_ERZEUGUNG and v is not None and v > 0:
            erzeugung += v
    gas = werte.get("erdgas")
    verlauf = []
    def reihe(n):
        return next((p["data"] for p in typen if p["name"] == n), [None] * len(ts))
    L, R, G, W1, W2, S = (reihe(n) for n in ("Load", "Residual load", "Fossil gas", "Wind onshore", "Wind offshore", "Solar"))
    for i in range(0, len(ts)):
        if L[i] is None:
            continue
        ws = sum(x for x in (W1[i], W2[i], S[i]) if x is not None)
        verlauf.append([ts[i], r(L[i], 0), r(R[i], 0), r(G[i], 0), r(ws, 0)])
    schreibe("strommix.json", {
        "quelle": QUELLE,
        "einheit": "MW (Anteile in %)",
        "zeit": ts[idx],
        "werte": werte,
        "erzeugung_summe_mw": round(erzeugung),
        "gas_anteil_erzeugung_prozent": r(gas / erzeugung * 100) if gas and erzeugung else None,
        "hinweis_saldo": "handelssaldo: negativ = Export, positiv = Import (aus Abgleich Erzeugung minus Last am 28.11.2026 abgeleitet, unbestätigt)",
        "spalten": ["unix", "last", "residuallast", "erdgas", "wind_solar"],
        "verlauf": verlauf,
    })


# ---------------- Grenzüberschreitende physikalische Flüsse ----------------
def cbpf():
    heute = datetime.now(timezone.utc).date()
    d, start = None, None
    # end = morgen, sonst endet die Abfrage um 00:00 UTC des heutigen Tages (Prüfung #19)
    for tage in (1, 2):  # Energy-Charts liefert cbpf mit Verzug; ohne start/end HTTP 500
        start = heute - timedelta(days=tage)
        try:
            d = hole("/cbpf?country=de&start=%s&end=%s" % (start.isoformat(), (heute + timedelta(days=1)).isoformat()), versuche=2)
            if d.get("unix_seconds"):
                break
        except RuntimeError:
            d = None
    if not d or not d.get("unix_seconds"):
        raise RuntimeError("cbpf ohne Daten (auch Vortag)")
    ts = d["unix_seconds"]
    cs = [c for c in d.get("countries", []) if c.get("name") != "sum"]
    # letzter Zeitpunkt, an dem mindestens 3 Grenzen einen Wert ungleich 0 haben
    # (die letzten Viertelstunden sind oft noch unvollständig und stehen auf 0)
    def voll(i):
        return sum(1 for c in cs if i < len(c.get("data") or []) and c["data"][i] not in (None, 0, 0.0)) >= 3
    idx = max((i for i in range(len(ts)) if voll(i)), default=None)
    if idx is None:
        raise RuntimeError("cbpf: keine vollständigen Zeitpunkte")
    laender = []
    for c in d.get("countries", []):
        daten = c.get("data") or []
        gueltig = [v for v in daten[: idx + 1] if v is not None]
        if not gueltig:
            continue
        laender.append({"name": c["name"], "wert_gw": daten[idx] if idx < len(daten) else None, "unix": ts[idx],
                        "mittel_gw": round(sum(gueltig) / len(gueltig), 3)})
    schreibe("cbpf.json", {
        "quelle": QUELLE,
        "einheit": "GW",
        "zeitraum": [ts[0], ts[-1]],
        "hinweis": "Vorzeichen laut Energy-Charts-Darstellung; Bedeutung (Import/Export) nicht geprüft – unbestätigt. 'sum' = Summe aller Grenzen.",
        "laender": laender,
    })


# ---------------- Stromampel (signal) ----------------
def signal():
    d = hole("/signal?country=de")
    ts = d.get("unix_seconds") or []
    if not ts:
        raise RuntimeError("leere Antwort signal")
    jetzt = time.time()
    idx = max((i for i, t in enumerate(ts) if t <= jetzt), default=0)
    s, sh = d.get("signal") or [], d.get("share") or []
    schreibe("signal.json", {
        "quelle": QUELLE,
        "erklaerung": "Energy-Charts-Stromampel: Erneuerbaren-Anteil; Signal 0 = rot, 1 = gelb, 2 = grün (laut Energy-Charts, Bedeutung der Stufen nicht geprüft)",
        "substitute": d.get("substitute"),
        "jetzt": {"unix": ts[idx], "signal": s[idx] if idx < len(s) else None, "anteil": sh[idx] if idx < len(sh) else None},
        "spalten": ["unix", "signal", "anteil"],
        "verlauf": [[t, s[i] if i < len(s) else None, sh[i] if i < len(sh) else None] for i, t in enumerate(ts)],
    })


# ---------------- Wind/Solar-Prognose + installierte Leistung ----------------
def prognose():
    reihen = {}
    for typ in ("wind_onshore", "wind_offshore", "solar"):
        d = hole("/public_power_forecast?country=de&production_type=%s&forecast_type=current" % typ)
        reihen[typ] = dict(zip(d.get("unix_seconds") or [], d.get("forecast_values") or []))
    zeiten = sorted(set().union(*[set(x) for x in reihen.values()]))
    if not zeiten:
        raise RuntimeError("keine Prognosewerte")
    # auf Stunden verdichten
    std = {}
    for t in zeiten:
        h = int(t // 3600) * 3600
        e = std.setdefault(h, {k: [] for k in reihen})
        for k in reihen:
            v = reihen[k].get(t)
            if v is not None:
                e[k].append(v)
    verlauf = []
    for h in sorted(std):
        e = std[h]
        verlauf.append([h] + [round(sum(e[k]) / len(e[k])) if e[k] else None for k in ("wind_onshore", "wind_offshore", "solar")])
    schreibe("prognose.json", {
        "quelle": QUELLE + " (public_power_forecast, forecast_type=current)",
        "einheit": "MW, Stundenmittel",
        "spalten": ["unix", "wind_onshore", "wind_offshore", "solar"],
        "verlauf": verlauf,
    })


def installiert():
    d = hole("/installed_power?country=de&time_step=monthly&installation_decommission=false")
    zeit = d.get("time") or []
    werte = {}
    for p in d.get("production_types") or []:
        daten = p.get("data") or []
        idx = max((i for i, v in enumerate(daten) if v is not None), default=None)
        if idx is not None:
            werte[p["name"]] = daten[idx]
    if not werte:
        raise RuntimeError("keine installierte Leistung")
    schreibe("installiert.json", {
        "quelle": QUELLE + " (installed_power, monatlich)",
        "einheit": "GW",
        "monat": zeit[-1] if zeit else None,
        "werte": werte,
    })


def main():
    os.makedirs(DATA, exist_ok=True)
    schritt("frequenz", frequenz)
    schritt("strommix", strommix)
    schritt("cbpf", cbpf)
    schritt("signal", signal)
    schritt("prognose", prognose)
    schritt("installiert", installiert)
    try:
        schreibe("fehler.json", {"fehler": fehler})
        schreibe("meta.json", {"quellen": status, "skript": "scripts/fetch.py"})
    except Exception as e:
        print("Konnte Statusdateien nicht schreiben:", e, file=sys.stderr)
    print("fertig, Fehler:", len(fehler))
    return 0


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
    sys.exit(0)
