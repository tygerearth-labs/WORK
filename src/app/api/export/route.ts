import { NextRequest, NextResponse } from 'next/server'
import { ensureDB } from '@/lib/store'
import { buildStockWorkbook, buildSalesWorkbook, buildHarianWorkbook, buildFullBackup } from '@/lib/export'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  await ensureDB()
  const sp = req.nextUrl.searchParams
  const type = sp.get('type') || 'stock'
  const from = sp.get('from') || undefined
  const to = sp.get('to') || undefined
  const month = sp.get('month') || undefined

  let buf: Buffer
  let filename: string
  // type=sales bisa dipanggil dengan month=YYYY-MM (halaman Target) → ubah jadi rentang from/to
  if (type === 'sales' && month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split('-').map(Number)
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const f = `${month}-01`
    const t2 = `${month}-${String(last).padStart(2, '0')}`
    buf = buildSalesWorkbook(f, t2)
    filename = `report-penjualan_${month}.xlsx`
  } else if (type === 'dbjson') {
    buf = buildFullBackup()
    filename = `backup-db-popup_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
  } else if (type === 'sales') {
    buf = buildSalesWorkbook(from, to)
    filename = `report-penjualan${from ? '_' + from : ''}${to ? '_sd_' + to : ''}.xlsx`
  } else if (type === 'harian') {
    const m = month || new Date().toISOString().slice(0, 7)
    buf = buildHarianWorkbook(m)
    filename = `penjualan-harian_${m}.xlsx`
  } else {
    buf = buildStockWorkbook()
    filename = 'report-stock-popup.xlsx'
  }

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
