/**
 * Repository data offline (Fase 1 — lihat DESIGN-MESIN-TRANSAKSI.md).
 *
 * Satu pintu untuk: statistik salinan, export (file JSON), dan pulihkan (import).
 * Salinan berisi respons GET API terakhir per URL — dibuat otomatis oleh api()
 * setiap halaman membaca data saat online. Restore MENGGANTI seluruh salinan
 * dengan isi file, tapi TIDAK menimpa identitas perangkat ini (id & nama tetap).
 */

import { cacheAll, cacheClear, cachePut, metaGet, metaPut, storageEstimate, requestPersistence, type CacheEntry } from './idb'
import { getDeviceId, getDeviceName } from './device'

export interface OfflineExport {
  format: 'popwork-offline'
  version: 1
  exportedAt: string
  /** identitas perangkat PEMBUAT file (hanya informasi — tidak di-restore) */
  createdBy: { id: string; name: string }
  entries: CacheEntry[]
}

export interface OfflineStats {
  entries: number
  newest?: string
  usage?: number
  quota?: number
  persisted?: boolean
}

/** Bungkus seluruh isi database lokal + identitas perangkat pembuat. */
export async function exportOffline(): Promise<OfflineExport> {
  const entries = await cacheAll()
  return {
    format: 'popwork-offline',
    version: 1,
    exportedAt: new Date().toISOString(),
    createdBy: { id: getDeviceId(), name: getDeviceName() },
    entries,
  }
}

/**
 * Pulihkan salinan dari hasil exportOffline(). Mengganti SELURUH isi salinan
 * lokal. Identitas perangkat ini tidak diubah. Return jumlah entri yang dipulihkan.
 * Throw Error dengan pesan Indonesia bila format file tidak dikenal.
 */
export async function importOffline(raw: unknown): Promise<{ entries: number }> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('File bukan data offline yang valid.')
  }
  const f = raw as Partial<OfflineExport>
  if (f.format !== 'popwork-offline' || !Array.isArray(f.entries)) {
    throw new Error('Format file tidak dikenal. Pakai file hasil Export Data Offline dari aplikasi ini.')
  }
  await cacheClear()
  let n = 0
  for (const e of f.entries) {
    if (!e || typeof e.url !== 'string' || !e.url) continue
    await cachePut(e.url, e.data)
    n++
  }
  if (typeof f.exportedAt === 'string') {
    await metaPut('lastRestoredFrom', { exportedAt: f.exportedAt, restoredAt: new Date().toISOString() })
  }
  return { entries: n }
}

/** Hapus semua salinan lokal (identitas perangkat tetap). */
export async function clearOffline(): Promise<void> {
  await cacheClear()
}

/** Statistik untuk kartu Settings: jumlah salinan, terbaru, pemakaian storage. */
export async function offlineStats(): Promise<OfflineStats> {
  const entries = await cacheAll()
  const newest = entries.reduce<string | undefined>((acc, e) => (!acc || e.ts > acc ? e.ts : acc), undefined)
  const est = await storageEstimate()
  const persisted = await requestPersistence()
  return {
    entries: entries.length,
    newest,
    usage: est?.usage,
    quota: est?.quota,
    persisted,
  }
}

/** Catatan terakhir kali file offline di-pulihkan (untuk ditampilkan). */
export async function lastRestoreInfo(): Promise<{ exportedAt: string; restoredAt: string } | undefined> {
  return await metaGet<{ exportedAt: string; restoredAt: string }>('lastRestoredFrom')
}
