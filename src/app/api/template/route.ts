import { NextRequest, NextResponse } from 'next/server'
import { buildTemplateStock } from '@/lib/stock-xlsx'

export const dynamic = 'force-dynamic'

/** GET /api/template?type=masuk|keluar — download template Excel stock masuk / keluar */
export async function GET(req: NextRequest) {
  const t = (req.nextUrl.searchParams.get('type') || 'masuk').toLowerCase()
  const jenis: 'masuk' | 'keluar' = t === 'keluar' ? 'keluar' : 'masuk'
  const buf = buildTemplateStock(jenis)
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="TEMPLATE-STOCK-${jenis.toUpperCase()}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
