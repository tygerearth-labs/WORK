import { NextResponse } from 'next/server'
import { ensureDB } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * GET /api/events — log kejadian terbaru (dipakai client utk notifikasi).
 * Ringan: hanya events (max 60) + counts kecil, TANPA data berat.
 */
export async function GET() {
  const db = await ensureDB()
  const events = db.events || []
  return NextResponse.json({
    events,
    lastId: events[0]?.id || 0,
    counts: {
      master: db.master.items.length,
      masterQty: db.master.items.reduce((s, i) => s + (i.q || 0), 0),
      stockReal: db.stockReal.length,
      salesImports: db.salesImports.length,
    },
  })
}
