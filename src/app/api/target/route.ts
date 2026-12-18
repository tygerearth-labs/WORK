import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, mutate, pushEvent, todayBangkok } from '@/lib/store'
import { buildTargetMonth, normalizeConfig } from '@/lib/target'
import type { TargetConfig } from '@/lib/types'

export const dynamic = 'force-dynamic'

/** GET /api/target?month=YYYY-MM — breakdown target bulanan + achievement penjualan */
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const month = (url.searchParams.get('month') || todayBangkok().slice(0, 7)).slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ message: 'Bulan tidak valid (format YYYY-MM).' }, { status: 400 })
  }
  const db = await ensureDB()
  return NextResponse.json(buildTargetMonth(db, month))
}

/** POST /api/target — simpan setting target bulan (value, pricePoint, rasio, pagi/siang, discount) */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const month = String(body?.month ?? '').slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ ok: false, message: 'Bulan tidak valid (format YYYY-MM).' }, { status: 400 })
  }
  const cfgIn = (body?.config ?? {}) as Partial<TargetConfig>
  // silent = auto-save dari halaman Target — jangan spam notifikasi
  const silent = body?.silent === true

  const saved = await mutate((db) => {
    db.target ??= {}
    const cur: TargetConfig = db.target[month] || {
      value: 0, pricePoint: 0, ratios: {}, pagi: 40, siang: 60, mingguPagi: 60, mingguSiang: 40, discounts: {},
    }
    const next = normalizeConfig(cfgIn, cur)
    db.target[month] = next

    // Notifikasi summary setting target (qty pakai price point efektif dari data)
    if (!silent) {
      try {
        const t = buildTargetMonth(db, month).totals
        pushEvent(
          db,
          'target',
          `Setting target ${month} disimpan`,
          `TARGET VALUE Rp ${t.value.toLocaleString('id-ID')} · QTY ${Math.round(t.qty).toLocaleString('id-ID')} pcs · PRICE POINT Rp ${t.pricePoint ? Math.round(t.pricePoint).toLocaleString('id-ID') : '—'}.`,
        )
      } catch {
        pushEvent(db, 'target', `Setting target ${month} disimpan`, `TARGET VALUE Rp ${next.value.toLocaleString('id-ID')}.`)
      }
    }
    return next
  })

  return NextResponse.json({ ok: true, month, config: saved })
}
