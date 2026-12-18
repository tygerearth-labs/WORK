/**
 * Wrapper IndexedDB minimal (tanpa dependency) — penyimpanan LOKAL per perangkat
 * untuk Fase 1 arsitektur baru (lihat DESIGN-MESIN-TRANSAKSI.md).
 *
 * Isi:
 *  - store `responses` : salinan respons GET API terakhir per URL (keyPath url)
 *  - store `meta`      : data kecil tambahan (mis. catatan sync, keyPath bebas)
 *
 * Prinsip: SEMUA fungsi aman-gagal — bila IndexedDB tidak tersedia (SSR, mode
 * private tertentu) fungsi mengembalikan null/undefined dan TIDAK pernah membuat
 * halaman error. Data server tetap sumber kebenaran; salinan ini hanya untuk
 * tampilan offline.
 */

const DB_NAME = 'popwork-offline'
const DB_VERSION = 1
const STORE_CACHE = 'responses'
const STORE_META = 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB tidak tersedia di lingkungan ini'))
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_CACHE)) {
          db.createObjectStore(STORE_CACHE, { keyPath: 'url' })
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB gagal dibuka'))
      req.onblocked = () => reject(new Error('IndexedDB terblokir tab lain'))
    })
    // promise gagal tidak boleh tersimpan selamanya — reset supaya bisa dicoba ulang
    dbPromise.catch(() => { dbPromise = null })
  }
  return dbPromise
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const req = fn(tx.objectStore(store))
        req.onsuccess = () => resolve(req.result as T)
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request gagal'))
      }),
  )
}

/** Satu entri salinan respons: data JSON + waktu disalin (ISO). */
export interface CacheEntry {
  url: string
  data: unknown
  ts: string
}

/** Simpan/perbarui salinan respons GET. Error di-swallow (tidak boleh ganggu UI). */
export async function cachePut(url: string, data: unknown): Promise<void> {
  try {
    const entry: CacheEntry = { url, data, ts: new Date().toISOString() }
    await run(STORE_CACHE, 'readwrite', (s) => s.put(entry))
  } catch {
    /* penyimpanan lokal penuh / tidak tersedia — abaikan */
  }
}

/** Ambil salinan respons berdasarkan URL. Null bila tidak ada / gagal. */
export async function cacheGet<T = unknown>(url: string): Promise<CacheEntry & { data: T } | null> {
  try {
    const hit = await run<CacheEntry | undefined>(STORE_CACHE, 'readonly', (s) => s.get(url))
    return hit ? (hit as CacheEntry & { data: T }) : null
  } catch {
    return null
  }
}

/** Semua salinan (urut URL) — untuk export & statistik. */
export async function cacheAll(): Promise<CacheEntry[]> {
  try {
    const all = await run<CacheEntry[]>(STORE_CACHE, 'readonly', (s) => s.getAll())
    return (all || []).sort((a, b) => a.url.localeCompare(b.url))
  } catch {
    return []
  }
}

/** Hapus seluruh salinan. */
export async function cacheClear(): Promise<void> {
  try {
    await run(STORE_CACHE, 'readwrite', (s) => s.clear())
  } catch {
    /* abaikan */
  }
}

export async function metaPut(key: string, value: unknown): Promise<void> {
  try {
    await run(STORE_META, 'readwrite', (s) => s.put(value, key))
  } catch {
    /* abaikan */
  }
}

export async function metaGet<T = unknown>(key: string): Promise<T | undefined> {
  try {
    return await run<T | undefined>(STORE_META, 'readonly', (s) => s.get(key))
  } catch {
    return undefined
  }
}

/** Perkiraan pemakaian storage (byte). Null bila API tidak tersedia. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
    const e = await navigator.storage.estimate()
    return { usage: e.usage || 0, quota: e.quota || 0 }
  } catch {
    return null
  }
}

/**
 * Minta browser agar data lokal TIDAK dihapus otomatis (persistent storage).
 * Safeguard "data tidak hilang setelah browser ditutup" — browser boleh menolak.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false
    return await navigator.storage.persist()
  } catch {
    return false
  }
}
