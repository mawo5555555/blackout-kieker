/* Blackout-Kieker · Service Worker: App-Hülle aus dem Cache, Daten network-first (Fallback Cache).
 * v0.3.0 (Prüfung #30): eigene Frist 8 s für Daten, Offline-Antworten mit Kennzeichen x-blackout-cache,
 * Daten-Cache bei activate auf 14 Tage begrenzt. */
const CACHE = 'blackout-kieker-v0.5.0';
const HUELLE = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'js/app.js', 'js/config.js', 'js/util.js', 'js/logik.js', 'js/ha.js', 'js/daten.js', 'js/md.js',
  'content/ANALYSE.md', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/leaflet-1.9.4/leaflet.js', 'vendor/leaflet-1.9.4/leaflet.css', 'vendor/leaflet-1.9.4/images/marker-icon.png', 'vendor/leaflet-1.9.4/images/marker-icon-2x.png', 'vendor/leaflet-1.9.4/images/marker-shadow.png', 'vendor/leaflet-1.9.4/images/layers.png', 'vendor/leaflet-1.9.4/images/layers-2x.png'];
const DATEN = 'blackout-kieker-daten';
const DATEN_MAX_TAGE = 14, FRIST_MS = 8000;

async function datenAufraeumen() {
  const c = await caches.open(DATEN); const grenze = Date.now() - DATEN_MAX_TAGE * 864e5;
  for (const req of await c.keys()) { const res = await c.match(req); const d = Date.parse(res?.headers.get('date') || ''); if (!isFinite(d) || d < grenze) await c.delete(req); }
}
async function ausCache(r) {
  const m = await caches.match(r); if (!m) return Response.error();
  const h = new Headers(m.headers); h.set('x-blackout-cache', '1');
  return new Response(await m.blob(), { status: m.status, statusText: m.statusText, headers: h });
}

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(HUELLE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE && n !== DATEN).map((n) => caches.delete(n)))).then(datenAufraeumen).catch(() => { }).then(() => self.clients.claim())); });

self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.pathname.includes('/auth/') || u.pathname.includes('/api/')) return;          // Home Assistant nie cachen
  if (u.hostname.endsWith('tile.openstreetmap.org')) return;                         // Kartenkacheln: Browser
  const istDaten = r.mode !== 'navigate' && (u.origin !== location.origin || u.pathname.includes('/data/') || u.search); // Seitenaufrufe (?demo, ?code=) = Hülle
  if (istDaten) { // network-first mit eigener Frist, danach Cache (gekennzeichnet)
    const ctl = new AbortController(); const z = setTimeout(() => ctl.abort(), FRIST_MS);
    e.respondWith(fetch(r, { signal: ctl.signal }).then((res) => { clearTimeout(z); if (res.ok) { const k = res.clone(); caches.open(DATEN).then((c) => c.put(r, k)); } return res; })
      .catch(() => { clearTimeout(z); return ausCache(r); }));
  } else {        // Hülle: cache-first, im Hintergrund auffrischen
    e.respondWith(caches.match(r, { ignoreSearch: true }).then((m) => {
      const netz = fetch(r).then((res) => { if (res.ok && !u.search) { const k = res.clone(); caches.open(CACHE).then((c) => c.put(r, k)); } return res; }).catch(() => m);
      return m || netz;
    }));
  }
});
