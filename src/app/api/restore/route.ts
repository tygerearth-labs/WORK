import { NextRequest, NextResponse } from 'next/server'
import { mutate, applyBackupPayload, stockViewRows } from '@/lib/store'
import type { RestoreResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * RESTORE — pulihkan seluruh data dari file backup (hasil /api/export?type=dbjson).
 * POST FormData { file: backup-db-popup-*.json, confirm: 'RESTORE' }
 *
 * Amannya:
 *  - wajib konfirmasi ketik RESTORE (satu level dgn reset di halaman yang sama)
 *  - hanya key yang ADA di file yang ditimpa — backup lama tidak menghapus data
 *    yang tidak disertainya (mis. backup tanpa histLog tidak menghapus history)
 *  - setelah timpa, data dinormalisasi + dimigrasi (rebuild histLog dari scanLog)
 *  - respons membawa hitungan tiap data + patokan stock real supaya keberhasilan
 *    restore bisa dicek langsung di layar (Masuk − Keluar − Terjual = Sisa)
 */
export async function POST(req: NextRequest) {
  const fd = await req.formData().catch(() => null)
  if (!fd) {
    return NextResponse.json({ message: 'Kirim file backup sebagai FormData (field "file")' }, { status: 400 })
  }
  if (String(fd.get('confirm') || '') !== 'RESTORE') {
    return NextResponse.json({ message: 'Konfirmasi harus mengetik RESTORE' }, { status: 400 })
  }
  const file = fd.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ message: 'File backup (.json) tidak ditemukan' }, { status: 400 })
  }

  let payload: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(await file.text()) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>
  } catch {
    payload = null
  }
  if (!payload || (payload.master === undefined && payload.stockReal === undefined)) {
    return NextResponse.json({ message: 'Struktur file tidak dikenali — ini bukan backup aplikasi ini (butuh key "master" / "stockReal"). Gunakan file hasil tombol "Download Backup (JSON)".' }, { status: 400 })
  }

  const exportedAt = typeof payload.exportedAt === 'string' ? payload.exportedAt : undefined

  const result = await mutate((db): RestoreResponse => {
    const applied = applyBackupPayload(db, payload as Record<string, unknown>)
    if (applied === 0) {
      throw new Error('Tidak ada key yang bisa dipulihkan dari file ini')
    }
    const vis = stockViewRows(db)
    return {
      ok: true,
      exportedAt,
      appliedKeys: applied,
      counts: {
        master: db.master.items.length,
        sizes: db.sizes.rows.length,
        bmc: db.bmc?.rows.length || 0,
        stockReal: db.stockReal.length,
        scanLog: db.scanLog.length,
        histLog: db.histLog?.length || 0,
        salesImports: db.salesImports.length,
      },
      patokan: {
        masuk: vis.reduce((s, v) => s + v.masuk, 0),
        keluar: vis.reduce((s, v) => s + v.out, 0),
        terjual: vis.reduce((s, v) => s + v.sold, 0),
        sisa: vis.reduce((s, v) => s + v.r.qty, 0),
      },
    }
  })

  return NextResponse.json(result)
}
