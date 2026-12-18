import { neon } from '@neondatabase/serverless'

/**
 * Klien Neon Postgres (neon-http — cocok untuk serverless/Vercel: tanpa
 * koneksi persisten, tiap query lewat HTTP/fetch).
 *
 * Aktif hanya bila env DATABASE_URL di-set. Tanpa DATABASE_URL aplikasi
 * berjalan mode file lokal (data/db.json) — lihat src/lib/store.ts.
 */

type SqlClient = ReturnType<typeof neon>

const g = globalThis as unknown as { __popsql?: SqlClient; __popWarned?: boolean }

/**
 * Neon aktif hanya bila DATABASE_URL benar-benar valid (postgresql(s)://user:pass@host/db).
 * Bila formatnya salah, aplikasi jatuh ke mode file lokal — lebih baik daripada 500
 * terus-menerus karena env kosong / salah paste.
 */
export function neonEnabled(): boolean {
  const url = (process.env.DATABASE_URL || '').trim()
  if (!url) return false
  if (!/^postgres(ql)?:\/\/[^\s@]+@[^\s@]+\/[^\s?]+/.test(url)) {
    if (!g.__popWarned) {
      g.__popWarned = true
      console.warn('DATABASE_URL ter-set tetapi formatnya tidak valid — memakai mode file lokal (data/db.json).')
    }
    return false
  }
  return true
}

export function getSql(): SqlClient {
  if (!neonEnabled()) {
    throw new Error('DATABASE_URL belum di-set — backend Neon tidak aktif.')
  }
  if (!g.__popsql) {
    g.__popsql = neon(process.env.DATABASE_URL as string)
  }
  return g.__popsql
}

/**
 * Deteksi error KUOTA Neon (paket gratis 190 jam compute/bulan).
 * Neon mengembalikan pesan seperti: "compute hours quota exceeded",
 * "you've used 100% of your compute hours", dsb.
 */
export function isQuotaError(msg: string): boolean {
  return /quota|compute hours|limit reached|exceeded|suspended|payment required|insufficient|billing/i.test(msg)
}

/** Bungkus error Neon agar pesannya jelas di log Vercel / response 500. */
export function wrapDbError(e: unknown): Error {
  const msg = e instanceof Error ? e.message : String(e)
  if (isQuotaError(msg)) {
    return new Error(
      'KUOTA NEON HABIS (paket gratis = 190 jam compute/bulan). ' +
        'Solusi: tunggu reset otomatis tanggal 1 atau upgrade plan di console.neon.tech. ' +
        'Data TIDAK hilang. Detail teknis: ' + msg,
    )
  }
  return new Error(
    `Database Neon gagal: ${msg} — periksa DATABASE_URL di environment (Vercel Project Settings → Environment Variables).`,
  )
}
