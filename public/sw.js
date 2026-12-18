/* Warga Ngawi — Service Worker (PWA)
 * Strategi sederhana & aman:
 *  - Navigasi halaman : network-first, fallback ke cache (offline)
 *  - API (/api/*)     : selalu network (data harus segar), TANPA cache
 *  - Aset statis (ikon, _next/static, manifest): cache-first + backfill
 *  - Push notification: ditampilkan bila server mengirim push (opsional)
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

/* Notifikasi: bila ada push dari server (opsional, siap pakai) */
self.addEventListener('push', (event) => {
  let data = { title: 'Warga Ngawi', body: 'Ada pembaruan data baru.' }
  try {
    if (event.data) data = { ...data, ...event.data.json() }
  } catch {
    if (event.data) data.body = event.data.text()
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || 'popup-update',
      data: { url: data.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) return c.focus()
      }
      return self.clients.openWindow(url)
    }),
  )
})
