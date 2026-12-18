import { NextResponse } from 'next/server'
import { neonEnabled, getSql, isQuotaError } from '@/lib/neon'
import { ensureDB, todayBangkok } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * GET /api/health — DIAGNOSTIK BACKEND satu klik (tidak pernah throw).
 *
 * Buka https://<domain>/api/health di browser untuk tahu PASTI kenapa API error:
 *   - backend: neon (DATABASE_URL ter-set & valid) atau file (db.json lokal)
 *   - ping Neon + durasi → error kuota / kredensial / jaringan
 *   - tabel app_state ada? dokumen app seberapa besar?
 *   - mode file: db.json terbaca? folder data bisa ditulis?
 *
 * Selalu HTTP 200 dengan status per pengecekan — bila database mati, bagian
 * `checks` berisi pesan error aslinya (kuota/kredensial/jaringan).
 */

function maskUrl(url: string): string | null {
  const m = url.match(/^postgres(ql)?:\/\/([^:@\s]+)(:[^@\s]*)?@([^/\s]+)\/([^?\s]+)(\S*)$/)
  if (!m) return null
  return `postgresql://${m[2]}:***@${m[4]}/${m[5]}${m[6] || ''}`
}

interface Check {
  ok: boolean
  detail: string
  ms?: number
}

export async function GET() {
  const url = (process.env.DATABASE_URL || '').trim()
  const neon = neonEnabled()
  const checks: Record<string, Check> = {}

  if (neon) {
    // 1) ping paling dasar
    const t0 = Date.now()
    try {
      await getSql()`SELECT 1 AS ok`
      checks.ping = { ok: true, detail: 'SELECT 1 — koneksi Neon hidup', ms: Date.now() - t0 }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const kind = isQuotaError(msg)
        ? 'KUOTA HABIS — tunggu reset tanggal 1 / upgrade plan Neon'
        : /password|authentication|role/i.test(msg)
          ? 'KREDENSIAL SALAH — user/password di DATABASE_URL tidak cocok'
          : /ENOTFOUND|getaddrinfo|fetch failed|network|timeout/i.test(msg)
            ? 'HOST TIDAK TERSAMBUNG — cek endpoint Neon (mungkin project/branch dihapus)'
            : 'Error database — lihat detail'
      checks.ping = { ok: false, detail: `${kind}: ${msg}`.slice(0, 500) }
    }

    // 2) schema + dokumen app (hanya bila ping hidup)
    if (checks.ping?.ok) {
      const t1 = Date.now()
      try {
        const rows = (await getSql()`
          SELECT pg_total_relation_size('app_state') AS tbl_bytes,
                 length(doc) AS doc_chars, version, updated_at
          FROM app_state WHERE id = 1 LIMIT 1`) as { tbl_bytes: string | number; doc_chars: string | number; version: string | number; updated_at: string | Date }[]
        if (rows.length) {
          const kb = Math.round(Number(rows[0].tbl_bytes) / 1024)
          checks.state = {
            ok: true,
            detail: `app_state ada — dokumen ${kb} KB, version ${rows[0].version}, update terakhir ${new Date(rows[0].updated_at as string).toISOString()}`,
            ms: Date.now() - t1,
          }
        } else {
          checks.state = { ok: true, detail: 'app_state ada, baris id=1 belum ada — akan dibuat otomatis saat pertama dipakai' }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        checks.state = { ok: false, detail: /does not exist/i.test(msg) ? 'Tabel app_state belum ada — dibuat otomatis saat pertama dipakai' : msg.slice(0, 400) }
      }
    }
  } else {
    // mode file — cek db.json + writability (di Vercel filesystem READ-ONLY!)
    checks.backend = { ok: true, detail: 'Mode file lokal (data/db.json)' }
    try {
      const { statSync, existsSync } = await import('fs')
      const path = `${process.cwd()}/data/db.json`
      if (existsSync(path)) {
        const st = statSync(path)
        checks.file = { ok: true, detail: `db.json ada — ${(st.size / 1024).toFixed(0)} KB, modified ${st.mtime.toISOString()}` }
      } else {
        checks.file = { ok: false, detail: 'data/db.json TIDAK ada di bundle deployment — mulai dari database kosong' }
      }
    } catch (e) {
      checks.file = { ok: false, detail: e instanceof Error ? e.message : String(e) }
    }
    try {
      const { writeFileSync, rmSync } = await import('fs')
      const tmp = `${process.cwd()}/data/.health-write-test`
      writeFileSync(tmp, 'ok')
      rmSync(tmp)
      checks.writable = { ok: true, detail: 'Folder data bisa ditulis (dev lokal / self-host)' }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      checks.writable = {
        ok: false,
        detail: /EROFS|read-only|eperm|eacc/i.test(msg)
          ? 'FILESYSTEM READ-ONLY (serverless Vercel) — WAJIB set DATABASE_URL Neon! Tanpa itu semua operasi tulis gagal. Vercel Project Settings → Environment Variables → DATABASE_URL = connection string Neon.'
          : msg,
      }
    }
  }

  const allOk = Object.values(checks).every((c) => c.ok)

  // ensureDB sekali sebagai uji menyeluruh (bila ping Neon hidup, ini pasti sukses)
  let appDb: { ok: boolean; detail: string }
  try {
    const db = await ensureDB()
    appDb = { ok: true, detail: `ensureDB OK — ${db.master.items.length} kode master, ${db.histLog?.length || 0} entri history, ${db.salesImports.length} import penjualan` }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    appDb = { ok: false, detail: isQuotaError(msg) ? 'KUOTA HABIS: ' + msg.slice(0, 300) : msg.slice(0, 400) }
  }

  return NextResponse.json({
    ok: allOk && appDb.ok,
    time: new Date().toISOString(),
    today: todayBangkok(),
    runtime: {
      node: process.version,
      vercel: Boolean(process.env.VERCEL),
      region: process.env.VERCEL_REGION || null,
    },
    backend: neon ? 'neon' : 'file',
    database_url: {
      set: Boolean(url),
      formatValid: neon,
      masked: url ? maskUrl(url) : null,
    },
    checks,
    appDb,
    petunjuk:
      'Bila backend neon dan checks.ping gagal dengan KUOTA HABIS: paket gratis Neon = 190 jam compute/bulan. Data TIDAK hilang; tunggu reset otomatis tanggal 1 atau upgrade plan di console.neon.tech.',
  })
}
