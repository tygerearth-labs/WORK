/* Warga Ngawi — Service Worker (PWA)
 * Strategi sederhana & aman:
 *  - Navigasi halaman : network-first, fallback ke cache (offline)
 *  - API (/api/*)     : selalu network (data harus segar), TANPA cache
 *  - Aset statis (ikon, _next/static, manifest): cache-first + backfill
 */
const CACHE = 'popup-cache-v5'
const CORE = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {}),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  if (url.origin !== location.origin) return
  // jangan sentuh hot-reload dev server & API (data harus selalu segar)
  if (url.pathname.startsWith('/api/')) return
  if (url.pathname.includes('/_next/webpack-hmr')) return

  // navigasi halaman: network-first, fallback cache
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          return res
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('/'))),
    )
    return
  }

  // JS/CSS bundle _next/static: NETWORK-FIRST (selalu segar) + fallback cache saat offline.
  // Di dev/preview URL chunk TIDAK berubah saat kode diupdate — cache-first membuat
  // tampilan lama mentah permanen setelah webapp diperbarui.
  const isCode = url.pathname.startsWith('/_next/static/')
  // ikon/manifest/gambar: jarang berubah — cache-first + backfill (cepat)
  const isAsset = url.pathname.startsWith('/icon-') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/_next/image')
  if (isCode) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error())),
    )
  } else if (isAsset) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
      }),
    )
  }
})
