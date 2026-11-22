export type FetchPolicy = "bypass" | "network-first" | "cache-first";

export type FetchRequestInfo = {
  url: string;
  method: string;
  mode?: string;
  destination?: string;
};

const STATIC_PATH = /\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?)$/i;

/** Decide how the service worker should handle a request. Keep in sync with SERVICE_WORKER_SOURCE. */
export function fetchPolicy(request: FetchRequestInfo, pageOrigin: string): FetchPolicy {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return "bypass";
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return "bypass";
  }
  if (url.protocol === "ws:" || url.protocol === "wss:") {
    return "bypass";
  }
  if (url.origin !== pageOrigin) {
    return "bypass";
  }
  const path = url.pathname;
  if (path === "/sw.js" || path === "/health" || path.startsWith("/api/")) {
    return "bypass";
  }
  if (
    request.mode === "navigate" ||
    request.destination === "document" ||
    path === "/" ||
    path === "/debug" ||
    path === "/manifest.webmanifest"
  ) {
    return "network-first";
  }
  if (path.startsWith("/assets/") || path.startsWith("/icons/") || STATIC_PATH.test(path)) {
    return "cache-first";
  }
  return "network-first";
}

/** Classic service worker source, served at /sw.js. Logic matches fetchPolicy. */
export const SERVICE_WORKER_SOURCE = `/* gm-engine service worker */
const CACHE = "gm-engine-v1";

function fetchPolicy(request, pageOrigin) {
  const method = (request.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return "bypass";
  }
  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return "bypass";
  }
  if (url.protocol === "ws:" || url.protocol === "wss:") {
    return "bypass";
  }
  if (url.origin !== pageOrigin) {
    return "bypass";
  }
  const path = url.pathname;
  if (path === "/sw.js" || path === "/health" || path.startsWith("/api/")) {
    return "bypass";
  }
  if (
    request.mode === "navigate" ||
    request.destination === "document" ||
    path === "/" ||
    path === "/debug" ||
    path === "/manifest.webmanifest"
  ) {
    return "network-first";
  }
  if (
    path.startsWith("/assets/") ||
    path.startsWith("/icons/") ||
    /\\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(path)
  ) {
    return "cache-first";
  }
  return "network-first";
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      cache.put(request, res.clone());
    }
    return res;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const res = await fetch(request);
  if (res && res.ok) {
    cache.put(request, res.clone());
  }
  return res;
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const policy = fetchPolicy(event.request, self.location.origin);
  if (policy === "bypass") {
    return;
  }
  event.respondWith(policy === "network-first" ? networkFirst(event.request) : cacheFirst(event.request));
});
`;
