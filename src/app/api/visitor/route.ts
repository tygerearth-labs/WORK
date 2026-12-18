import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, pushEvent, todayBangkok } from '@/lib/store'
import type { VisitorDayResponse } from '@/lib/types'

export const dynamic = 'force-dynamic'

function validHours(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,2}(:00)?$/.test(k)) continue
    const key = k.includes(':') ? k : `${k.padStart(2, '0')}:00`
    const n = Math.max(0, Math.round(Number(v) || 0))
    if (n > 0) out[key] = n
  }
  return out
}

/** GET /api/visitor?date=YYYY-MM-DD — visitor per jam satu tanggal + ringkasan otomatis */
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const date = (url.searchParams.get('date') || todayBangkok()).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ message: 'Tanggal tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  const db = await ensureDB()
  const rec = (db.daily || {})[date] || {}
  const hours: Record<string, number> = {}
  for (const [k, v] of Object.entries(rec.visitors || {})) {
    if (Number(v) > 0) hours[k] = Number(v)
  }

  // BUY otomatis: total struk unik (kolom ID Penjualan) dari import Excel yang sudah diposting
  const trxIds = new Set<string>()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    const day = imp.agg?.[date]
    if (!day) continue
    for (const id of day.trxIds || []) trxIds.add(id)
  }

  const total = Object.values(hours).reduce((s, v) => s + v, 0)
  const res: VisitorDayResponse = {
    date,
    hours,
    total,
    buy: trxIds.size,
    manualIn: rec.in || 0,
  }
  return NextResponse.json(res)
}

/** POST /api/visitor { date, hours: {"10:00": 12, ...} } — simpan input visitor per jam */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const date = String(body?.date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, message: 'Tanggal tidak valid (format YYYY-MM-DD).' }, { status: 400 })
  }
  const hours = validHours(body?.hours)
  if (hours === null) {
    return NextResponse.json({ ok: false, message: 'Data jam tidak valid. Contoh: { "10:00": 12, "11:00": 7 }' }, { status: 400 })
  }

  const record = await mutate((db) => {
    db.daily ??= {}
    const cur = { ...(db.daily[date] || {}) }
    cur.visitors = hours
    cur.updatedAt = new Date().toISOString()
    db.daily[date] = cur
    const totalVis = Object.values(hours).reduce((s, v) => s + v, 0)
    pushEvent(db, 'visitor', 'Visitor diinput', `${date} — total ${totalVis} pengunjung per jam.`)
    return cur
  })

  const total = Object.values(record.visitors || {}).reduce((s, v) => s + v, 0)
  return NextResponse.json({ ok: true, date, total, hours: record.visitors })
}
