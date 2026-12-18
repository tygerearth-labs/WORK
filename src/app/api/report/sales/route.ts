import { NextRequest, NextResponse } from 'next/server'
import { ensureDB } from '@/lib/store'
import { accumAddDay, accumToReport, newAccum } from '@/lib/sales-agg'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const db = await ensureDB()
  const sp = req.nextUrl.searchParams
  const from = sp.get('from') || ''
  const to = sp.get('to') || ''

  const acc = newAccum()
  let minDay = ''
  let maxDay = ''
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [date, day] of Object.entries(imp.agg || {})) {
      if (from && date < from) continue
      if (to && date > to) continue
      accumAddDay(acc, day, date)
      if (!minDay || date < minDay) minDay = date
      if (!maxDay || date > maxDay) maxDay = date
    }
  }

  const report = accumToReport(acc, from || minDay, to || maxDay)
  return NextResponse.json(report)
}
