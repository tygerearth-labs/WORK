import { NextRequest, NextResponse } from 'next/server'
import {
  ensureDB, mutate, normLabel, upsertStockRow, globalQOf,
  addAdjust, dayBangkok, BizError,
} from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * POST: penyesuaian manual stock real (+/-) — SELALU tercatat di ledger adjustLog
 * berikut keterangan (note). Adjust tidak lagi "diam-diam": angka Masuk (stock awal)
 * di halaman Stock Real tetap acuan scan masuk, selisih muncul sebagai komponen
 * ADJUST dalam persamaan sisa = masuk - keluar - terjual + adjust.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const artikel = String(body?.artikel ?? '').toUpperCase().trim()
  const sizeCode = String(body?.sizeCode ?? '').trim().toUpperCase()
  const sizeLabel = String(body?.sizeLabel ?? '').trim().toUpperCase()
  const delta = Number(body?.delta) || 0
  const note = String(body?.note ?? '').trim().slice(0, 200) || 'Adjust manual'
  if (!artikel || (!sizeLabel && !sizeCode)) {
    return NextResponse.json({ message: 'Artikel dan ukuran wajib diisi' }, { status: 400 })
  }
  if (!delta) {
    return NextResponse.json({ message: 'Delta (+/-) wajib diisi' }, { status: 400 })
  }

  const db = await ensureDB()
  let label = sizeLabel
  let code = sizeCode
  if (!label && code) {
    const sr = db.sizes.rows.find((r) => r.active && r.code === code)
    label = sr?.label || code
  }
  if (label && !code) {
    const sr = db.sizes.rows.find((r) => r.active && normLabel(r.label) === label)
    code = sr?.code || ''
  }

  const exists = db.master.items.some((i) => i.kode.startsWith(artikel))
  if (!exists) {
    return NextResponse.json({ message: `Artikel ${artikel} tidak ada di Master Stock` }, { status: 404 })
  }

  try {
    const out = await mutate((d) => {
      const row = findStockRowOf(d, artikel, label)
      const before = row?.qty ?? 0
      const updated = upsertStockRow(d, artikel, code, label, delta) // adjust: tanpa flow counter
      const after = updated.qty
      addAdjust(d, {
        id: crypto.randomUUID(),
        ts: new Date().toISOString(),
        date: dayBangkok(new Date().toISOString()),
        artikel,
        sizeCode: code,
        sizeLabel: label,
        before,
        after,
        delta,
        note,
        src: 'adjust',
      })
      return { qty: after, before }
    })
    const gq = globalQOf(db, artikel)
    return NextResponse.json({ ok: true, artikel, sizeLabel: label, qty: out.qty, before: out.before, note, masterQ: gq.q })
  } catch (e) {
    if (e instanceof BizError) {
      return NextResponse.json({ ok: false, code: e.code, message: e.message, ...e.payload }, { status: 400 })
    }
    throw e
  }
}

function findStockRowOf(db: import('@/lib/types').DB, artikel: string, label: string) {
  return db.stockReal.find((r) => r.artikel === artikel && normLabel(r.sizeLabel) === normLabel(label))
}
