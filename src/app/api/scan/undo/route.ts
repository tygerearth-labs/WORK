import { NextRequest, NextResponse } from 'next/server'
import { mutate, normLabel, upsertStockRow, removeHistBySrc } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** POST: batalkan satu entri scan (kurangi kembali qty) */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const id = String(body?.id ?? '')
  const res = await mutate((db) => {
    const idx = db.scanLog.findIndex((e) => e.id === id)
    if (idx === -1) return { error: 'Entri scan tidak ditemukan' }
    const entry = db.scanLog[idx]
    upsertStockRow(db, entry.artikel, entry.sizeCode, entry.sizeLabel, -entry.qty, { kind: 'masuk-undo' })
    db.scanLog.splice(idx, 1)
    removeHistBySrc(db, id)
    return { ok: true, artikel: entry.artikel, sizeLabel: entry.sizeLabel, qty: entry.qty }
  })
  if ('error' in res && res.error) {
    return NextResponse.json({ message: res.error }, { status: 404 })
  }
  return NextResponse.json(res)
}
