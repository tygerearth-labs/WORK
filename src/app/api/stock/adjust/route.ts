import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, normLabel, pushEvent, upsertStockRow, globalQOf } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** POST: penyesuaian manual stock real (+/-) */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const artikel = String(body?.artikel ?? '').toUpperCase().trim()
  const sizeCode = String(body?.sizeCode ?? '').trim().toUpperCase()
  const sizeLabel = String(body?.sizeLabel ?? '').trim().toUpperCase()
  const delta = Number(body?.delta) || 0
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

  const newQty = await mutate((d) => {
    const row = upsertStockRow(d, artikel, code, label, delta)
    pushEvent(d, 'stock', 'Penyesuaian stock real', `${artikel}${label ? ' · ' + label : ''} — ${delta > 0 ? '+' : ''}${delta} → ${row.qty} pcs.`)
    return row.qty
  })
  const gq = globalQOf(db, artikel)
  return NextResponse.json({ ok: true, artikel, sizeLabel: label, qty: newQty, masterQ: gq.q })
}
