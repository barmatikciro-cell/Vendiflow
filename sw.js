/* ======================
   VendiFlow - sw.js (robusto + DDT offline)
   Cache-first PWA con fallback offline
   ====================== */

const CACHE_NAME = "vendiflow-cache-v4"; // <-- versione nuova per forzare refresh cache

// Normalizza una lista di URL da mettere in cache
function coreAssets(scope) {
  // scope termina sempre con uno slash
  const root = scope;                    // es. https://dominio/app/
  const idx  = root + "index.html";

  return [
    root,              // "/app/" o "/"
    idx,               // "/app/index.html"
    "./",              // compat vecchi riferimenti
    "./index.html",
    "./style.css",
    "./app.js",
    "./manifest.json",

    // icone (se non esistono vengono ignorate)
    "./icons/icon-192.png",
    "./icons/icon-256.png",
    "./icons/icon-384.png",
    "./icons/icon-512.png",
    "./icons/maskable-512.png",

    // 🔹 PAGINE DDT da avere SEMPRE disponibili offline
    "./DDT/index.html",
    "./DDT_AUTONOMO/Index.html"
  ];
}

// Install: precarica gli asset core (inclusi DDT)
self.addEventListener("install", (event) => {
  const scope = self.registration.scope; // include la base del sito
  const ASSETS = coreAssets(scope);

  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // addAll fallisce se un asset 404: per sicurezza fetchiamo singolarmente
    await Promise.all(ASSETS.map(async (u) => {
      try {
        const res = await fetch(u, { cache: "reload" });
        if (res.ok) await cache.put(u, res.clone());
      } catch (_) { /* ignora asset mancanti */ }
    }));
  })());

  self.skipWaiting();
});

// Activate: pulisci cache vecchie e prendi controllo subito
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    // Abilita eventualmente la Navigation Preload (se supportata)
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch {}
    }
  })());
  self.clients.claim();
});

// Helper: prova a rispondere dalla cache con diverse chiavi equivalenti
async function matchAny(cache, request) {
  const url = new URL(request.url);
  const candidates = new Set();

  // richiesta originale
  candidates.add(request);
  candidates.add(request.url);

  // index fallbacks
  if (request.mode === "navigate") {
    candidates.add("./index.html");
    candidates.add("/index.html");
    candidates.add(new URL("./index.html", self.registration.scope).toString());
  }

  for (const key of candidates) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  return null;
}

// Fetch: 
// - Navigazioni: rete → cache → fallback (DDT se richiesto, altrimenti index)
// - Asset: cache-first, aggiorna in background; offline → icona di fallback per immagini
self.addEventListener("fetch", (event) => {
  const req = event.request;

  // Solo GET
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Navigazioni di pagina (es. quando apri DDT_AUTONOMO/Index.html)
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);

      // 1) prova rete (o navigation preload) e aggiorna cache
      try {
        const preload = await event.preloadResponse;
        const net = preload || await fetch(req);

        // 🔹 Se è una pagina DDT, salviamo ANCHE con la sua chiave specifica
        if (url.pathname.includes("/DDT_AUTONOMO/") || url.pathname.includes("/DDT/")) {
          cache.put(req, net.clone()).catch(()=>{});
        } else {
          // altrimenti usiamo index come fallback standard
          cache.put(new URL("./index.html", self.registration.scope).toString(), net.clone()).catch(()=>{});
        }

        return net;
      } catch {
        // 2) offline → prova cache diretta
        const cached = await matchAny(cache, req);
        if (cached) return cached;

        // 3) Se stavi cercando una pagina DDT, prova i file precache
        if (url.pathname.includes("/DDT_AUTONOMO/")) {
          const ddtAuto = await cache.match("./DDT_AUTONOMO/Index.html");
          if (ddtAuto) return ddtAuto;
        }
        if (url.pathname.includes("/DDT/")) {
          const ddt = await cache.match("./DDT/index.html");
          if (ddt) return ddt;
        }

        // 4) fallback finale: index.html
        const idx = await cache.match(new URL("./index.html", self.registration.scope).toString());
        return idx || Response.error();
      }
    })());
    return;
  }

  // Asset statici → cache-first con refresh in background
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req);
    if (cached) {
      // refresh in background
      fetch(req).then(res => {
        if (res && res.ok) cache.put(req, res.clone());
      }).catch(()=>{});
      return cached;
    }
    try {
      const net = await fetch(req);
      if (net && net.ok) cache.put(req, net.clone()).catch(()=>{});
      return net;
    } catch {
      if (req.destination === "image") {
        const fallback = await cache.match("./icons/icon-192.png");
        if (fallback) return fallback;
      }
      return Response.error();
    }
  })());
});